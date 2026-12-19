#!/usr/bin/env node
// A fake `codex app-server` (HarnessV3-ACP AC2-1): Codex's JSON-RPC lines without the `jsonrpc` field, its handshake,
// account, models, threads and turns, scripted by the turn's text:
//   (anything)       an echo: one message, streamed
//   ~holds <n>       the echo's model call reads n tokens: the thread's context holds that
//   ~work            reasoning, a file read, a command with output, a file change, a plan, then words
//   ~readboth        one command that reads two files (`cat a.txt b.txt`, two `read` actions), then words
//   ~approve         a command that asks approval first, with Codex's proposed rule, run or declined by the answer —
//                    its hooks around it, where its thread trusts them: one before it that refuses it asks nothing
//                    (`refused:<reason>`), and one that declined it runs none after it (each ~…-approve below too)
//   ~patch-approve   a file change that asks approval first
//   ~more-access     a request for network access
//   ~subagent        a sub-agent: a spawn call, the child thread's own items, a wait that reports it
//   ~subagent-slow   the same, its thread starting a while after the call (FAKE_CODEX_SPAWN_MS, 800 by default)
//   ~subagent-approve  a sub-agent's command that asks approval first, from the sub-agent's own thread
//   ~read-approve    a command that only reads, asking approval first
//   ~ps-read-approve, ~ps-approve  a command as Codex words one on Windows — its argv, PowerShell and `-Command` before
//                    the script, each word quoted as a POSIX shell would — that only reads, or removes a folder;
//                    FAKE_CODEX_POWERSHELL names the PowerShell
//   ~ps-far-read-approve  the same as ~ps-read-approve, of a file in a folder beside the thread's (`../far/a.txt`)
//   ~net-approve     a command asking approval to reach the network host it wants
//   ~fail            the turn fails on the plan's usage limit
//   ~fail-unsaid     the same, its end leaving the error to the notification before it
//   ~fail-spent      the same after a model call — its words, its usage — as a turn whose next call hits the limit
//   ~fail-tool       the same after a completed command, with no answer text
//   ~fail-compact    the same after Codex compacted its context at the turn's start, with nothing else done
//   ~fail-read       the same after a file read with a confirmed result
//   ~fail-ps         the same after a PowerShell file read
//   ~fail-bash       the same after a Bash file read
//   ~fail-effect     the same after a command with an external effect labelled as a read
//   ~fail-open       the same while a command is still unresolved
//   ~fail-edit       the same after adding the test file FAKE_CODEX_WRITE_ONCE
//   ~fail-calls      the same after two model calls, each with its usage
//   ~nextfails       an echo, and the thread's next turn fails on the plan's usage limit, saying and spending nothing
//   ~reroute         an echo, Codex having moved the turn to gpt-6-nano (model/rerouted)
//   ~latereroute     move a ~hooked turn after the test lets it finish
//   ~earlyreroute    report the move before acknowledging turn/start
//   ~nextreroute     (anywhere in a turn's words) the thread's next turn Codex moves off the model it was started on,
//                    to gpt-6-nano
//   ~stray-child     a sub-agent thread of this thread's that no reported call spawned
//   ~slow            words, then nothing until interrupted
//   ~ask             a question for the person (requestUserInput)
//   ~ask-withdrawn   the same, withdrawn (serverRequest/resolved) as Codex goes on without it
//   ~ask-nothing     a question that asks nothing
//   ~ask-crash       a question, the app-server exiting while it waits
//   ~elicit          an MCP server's form for the person (mcpServer/elicitation/request)
//   ~elicit-odd      the same, a form that asks nothing
//   ~mcp-approve     an MCP server's tool, Codex asking first as it does: the item started, then a form that asks
//                    nothing with the approval in its `_meta`; the tool runs on an accept, else fails as Codex says
//   ~compact         Codex compacts its context; with ~afterwords, after its first words, as between two model calls;
//                    with ~twice, twice in a row; with ~aftercall, a command before each compaction (`cmd_c1`, `cmd_c2`)
//                    and one after the last (`cmd_after`)
//   ~rename          Codex names the thread
//   ~limits          an update of the plan's windows, then words
//   ~account-change  another account signs in (account/updated); words once Filament has read its windows
//   ~crash           words, then the app-server exits (code 3)
//   ~waitfor <file>  words, then nothing until the file is there; then the turn ends (the parity harness's restart cuts
//                    one, and the turn that goes on with it ends once the harness says so)
//   ~lastwords       words, then, once FAKE_CODEX_EXIT_GATE (a file) is there, its last words and the turn's end, and
//                    the app-server exits (code 3): a test holds its output meanwhile, so Node says it exited before
//                    that is read (the bug report's X4)
//   ~steer           words, then nothing until the person's words come in (turn/steer), said back as `heard:<words>`;
//                    the turn ends after them unless they say ~again; a command each time the test ticks
//                    (FAKE_CODEX_TICK_DIR); with ~mcpcall <tool> <json>, a call of Filament's tool first (as
//                    ~mcpcall's below); with ~compactfirst, Codex compacts its context before its words (with
//                    ~aftercall, after a command of its own, `cmd_s1`); with
//                    ~twoedits (~threeedits), it changes two files (three) after them; with ~threefails, `npm test` fails three times in a
//                    row after them — with ~editbetween, a patch of a.txt, then of b.txt, between the runs
//                    — with ~threefolders, it fails once in each of three folders; with ~onerun, it runs once and passes;
//                    with ~quietruns <n>, `ls` runs n times, a step each, with no words between (~quietsay <k>,
//                    but words after the k-th);
//                    with ~readfile <path>, it reads the file with `cat`; with ~editfile <path>, it patches the file;
//                    with ~patchtwo <path> <new>, one patch edits the file and adds the new one (~patchfails <path>
//                    <new>, one that fails); with ~shellpatch <new>[,<new>…], a patch its shell runs
//                    (`apply_patch <<'EOF'`) adds the files.
//                    Each command with its hooks around it, as Codex runs one (`command`): words its hook after it
//                    gave the model are heard as steered words are
//   ~mcpcall <tool> <json>  a call of one of Filament's own tools over the MCP server its thread was given, its answer
//                    said back as `mcp:<text>`
//   ~servercall <server> <tool> <json>  a call of a tool of one of the chat's servers its thread was given, its answer
//                    said back by its length (`served:<characters>`), logged whole (`serverCall`)
//   ~review         a review turn, which takes no words (turn/steer refused) and runs until interrupted; it ticks too
//   ~hooked [<cmd>]  a command with its hooks around it, what they said said back (`refused:`, `ran`, `result:`,
//                    `context:`); with FAKE_CODEX_TICK_DIR, a command each tick until the file `done` is there; with
//                    ~stoprefuses, words steered while its Stop hook runs are refused; with ~cached, its first model
//                    call read from the provider's cache
//   ~shell <cmd>     its model runs one command with its shell, its hooks around it, then ends: `refused:<reason>`
//                    where its hook before it refused it, else `ran`
// Filament's hooks run as Codex runs them where a thread trusts them (`flagHooks`): around `~work`'s commands, each
// tick's, and `~mcpcall`'s; as a completed turn would end (Stop: a block goes on, `went on:<reason>`, and words
// steered while it runs are heard once it answers, `heard:<words>`); before a compaction. FAKE_CODEX_HOOKS=0 is a Codex without hooks; FAKE_CODEX_HOOKS=refuse, one that will not start with them.
// In a turn's words, whatever it runs, until the turn ends (`turnDials`): ~lagged, all Codex sends on its stream reaches
// Filament 300 ms late, as under load, while its hooks, which come another way, go at once; ~noend, a command's end
// never reaches Filament; ~strangerhooks, its hooks name a thread Codex never said.
// A turn/start on a thread a turn runs on goes into that turn, its words as turn/steer's, and the turn it names never
// starts: Codex as seen live (the bug report's X5).
// Filament's summary instruction (HarnessV3-ACP AC5-4) is answered with what the thread heard before it, in the shape
// asked for, its usage mostly read from the cache — in a fork of a thread (`thread/fork`), which holds what the thread
// heard; FAKE_CODEX_SUMMARY_TRIES=1: first a command that asks approval, run or declined by the answer;
// FAKE_CODEX_SUMMARY_GATE: a file it waits for before it answers.
// Codex compacting a thread when asked (`thread/compact/start`, AC5-5): a turn of its own, its one item the
// compaction, the thread then holding a summary of what it heard; FAKE_CODEX_COMPACT=fail fails that turn instead, and
// FAKE_CODEX_COMPACT_GATE names a file it waits for before it compacts, an interrupt meanwhile ending it. Once it has
// compacted it says what the thread holds now, 18,000 tokens or FAKE_CODEX_COMPACT_HELD (0: it says none).
// `thread/delete` forgets a thread. FAKE_CODEX_DROP_MS: `thread/unsubscribe` and `thread/delete` are answered after
// this long, each saying so in FAKE_CODEX_CALLS (`<method> answered`) as it is.
// FAKE_CODEX_SIGNED_OUT=1 reads as signed out; `provider`, as signed out with no sign-in needed (Codex on a configured
// provider); a file's path, as signed out until that file is there (a sign-in in a terminal); `home`, as signed out
// until `<CODEX_HOME>/fake-auth.json` is there (AC3-7). Its own sign-in (`account/login/start`, ChatGPT's page or a
// code for another computer's) completes after FAKE_CODEX_LOGIN_MS (150 by default), keeping the login in CODEX_HOME —
// FAKE_CODEX_LOGIN=fail fails it, `wait` never ends it until `account/login/cancel`; `account/logout` clears it.
// Run as `codex login` (`login` its first argument), it signs in in CODEX_HOME and exits 0. FAKE_CODEX_LIMITS_FAIL=1
// refuses the plan's windows; FAKE_CODEX_START_FAIL=1 exits at its start, saying why on stderr; FAKE_CODEX_RESUME_FAIL=1 refuses thread/resume; FAKE_CODEX_INJECT_FAIL=1 refuses
// thread/inject_items (`running`: while a turn of the thread runs alone); FAKE_CODEX_OVERFLOW_SEEDED=1 fails a turn on a thread given history items as too long for
// its window; FAKE_CODEX_READONLY=1 makes workspace-write read-only, as on an unset-up Windows, and `all` full access
// too, as a managed machine's requirements would;
// FAKE_CODEX_SLOW_START_MS: thread/start answers after this long, so a turn can be caught while its thread opens.
// FAKE_CODEX_SPENT=0 reports available plan usage with no credits. FAKE_CODEX_FAIL_QUIET=busy refuses before work.
// FAKE_CODEX_FAIL_QUIET=marked refuses only a message containing ~quota-here.
// FAKE_CODEX_FAIL_QUIET=1: every turn fails on the plan's usage limit after a model call that said nothing, its usage alone.
// FAKE_CODEX_INIT_GATE: a file; initialize is answered once it is there.
// FAKE_CODEX_THREAD_MODEL: the model a thread says it is on as it starts or resumes, whatever it was asked for.
// FAKE_CODEX_REPLY: a fixed model response instead of the default echo (for structured output).
// FAKE_CODEX_SERVED=1: a thread's start lists every MCP server its config gives it and logs them whole (`servedOf`).
// FAKE_CODEX_CALLS names a file each message the fake hears is appended to. FAKE_CODEX_SPENT=1: the plan's 5-hour
// window is spent (Codex says `rate_limit_reached`), the account has no credits and two reset credits, and
// `account/rateLimitResetCredit/consume` spends one — its key once, `alreadyRedeemed` again. FAKE_CODEX_CONSUME_LOST=1
// loses the first one's answer, an error in its place, as a timeout would.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { personWords } from "./person-words.mjs";
import { clockedAsk, playedClock } from "./agent-clock.mjs";

const env = process.env;
/** The login kept in CODEX_HOME, where FAKE_CODEX_SIGNED_OUT is `home`. */
const homeAuth = join(env.CODEX_HOME || ".", "fake-auth.json");
if (process.argv[2] === "login") {
  process.stdout.write(`Signing in to the fake Codex in ${env.CODEX_HOME || "its usual folder"}\r\n`);
  writeFileSync(homeAuth, JSON.stringify({ email: "dev@example.com" }));
  process.exit(0);
}
if (env.FAKE_CODEX_START_FAIL === "1") {
  process.stderr.write("Error: failed to initialize sqlite state runtime under ~/.codex\n");
  process.exit(1);
}
/** Whether no account is signed in now (FAKE_CODEX_SIGNED_OUT). */
const signedOut = () => {
  const s = env.FAKE_CODEX_SIGNED_OUT || "";
  if (s === "home") return !existsSync(homeAuth);
  return s === "1" || s === "provider" || (!!s && !existsSync(s));
};
/** The sign-in under way: its id and how it ends early. @type {{ id: string, timer: any } | null} */
let login = null;
const initial = existsSync(homeAuth) ? JSON.parse(readFileSync(homeAuth, "utf8")) : null;
/**
 * The account signed in; `~account-change` signs another in. An OpenAI API key's login (`account/login/start` of type
 * `apiKey`) keeps the key in CODEX_HOME, as Codex keeps it in its auth.json, and reads as Codex's `apiKey` account in
 * every app-server started after; a key that doesn't start `sk-` is refused, in words that repeat it.
 */
let account = /** @type {any} */ (initial?.OPENAI_API_KEY ? { type: "apiKey" } : { type: "chatgpt", email: initial?.email || "dev@example.com", planType: "plus" });
/** Whether the plan is spent (FAKE_CODEX_SPENT), its reset credits left, and the keys a credit was spent with. */
let spent = env.FAKE_CODEX_SPENT === "1";
let resetCredits = 2;
const redeemed = new Set();
/** Who waits for Filament to read the account's windows again. @type {(() => void) | null} */
let reread = null;
let buf = "";
let nextId = 1000;
/** Requests the fake sent, waiting for Filament's answer. @type {Map<number, (msg: any) => void>} */
const waiting = new Map();
/** @type {Map<string, { id: string, cwd: string, name: string | null, parent: string | null, heard?: string[], ephemeral?: boolean, injected?: boolean }>} */
const threads = new Map();
// FAKE_CODEX_HISTORY points at a test's empty profile. Its files outlive the process and unloads. Never
// persist the thread's launch config, hooks or MCP addresses. The first turn makes a new thread listable.
const history = env.FAKE_CODEX_TEST_HOME && env.CODEX_HOME === env.FAKE_CODEX_TEST_HOME ? env.FAKE_CODEX_TEST_HOME : env.FAKE_CODEX_HISTORY;
/** @param {string} id */
const record = (id) => history && /^[a-f0-9-]{36}$/.test(id) ? join(history, id + ".json") : null;
/** @param {string} id */
function saved(id) {
  const file = record(id);
  return file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}
/** @param {any} thread */
function persist(thread) {
  if (!history || !thread || thread.ephemeral) return;
  const { id, cwd, name, parent, heard, archived } = thread;
  const file = record(id);
  if (file) writeFileSync(file, JSON.stringify({ id, cwd, name, parent, heard, archived: !!archived }));
}
/** The turn running per thread: its id, how an interrupt ends it, what it does with words steered in, whether it is a
 *  review, which takes none, whether its Stop hook runs now (`stopping`), and whether it refuses words steered then
 *  (`refusesAtStop`). @type {Map<string, { id: string, onInterrupt: (() => void) | null, onSteer?: ((text: string, pictures?: number) => void) | null, review?: boolean, stopping?: boolean, refusesAtStop?: boolean }>} */
const running = new Map();
/** The script can answer a notice too. The calls and observations always log the actual roles. @type {Map<string, string>} */
const notices = new Map();
const noticeHead = "Filament's message for this turn:\n\n";
const steerHead = "Filament's note during this turn:\n\n";

/**
 * What a turn's words say of how Codex's stream and hooks go, for that thread until the turn ends (`play`, `end`):
 * `lagged`, Filament reads Codex's stream late, as under load — all sent there reaches it LAG_MS late, in order —,
 * while its hooks, which come another way, go at once; `noend`, a command's end never reaches Filament (`whole`);
 * `strangerhooks`, its hooks name a thread Codex never said on its stream (`hook`).
 * @type {Map<string, Set<string>>}
 */
const turnDials = new Map();
/** Whether a turn of the thread says the dial. @param {string} threadId @param {string} dial */
const dialed = (threadId, dial) => !!turnDials.get(threadId)?.has(dial);
const DIALS = ["lagged", "noend", "strangerhooks", "finishnow"];
/** Whether any thread's turn makes the stream lag. */
const lagging = () => [...turnDials.values()].some((d) => d.has("lagged"));
const LAG_MS = 300;
/** What waits to be written, in the order sent, each line once it is due. @type {{ line: string, at: number }[]} */
const lagged = [];
/** @type {NodeJS.Timeout | null} */
let lagTimer = null;
const drainLagged = () => {
  lagTimer = null;
  while (lagged.length && lagged[0].at <= Date.now()) process.stdout.write(/** @type {{ line: string }} */ (lagged.shift()).line);
  if (lagged.length) lagTimer = setTimeout(drainLagged, Math.max(0, lagged[0].at - Date.now()));
};
/** @param {any} msg */
const send = (msg) => {
  const line = JSON.stringify(msg) + "\n";
  const lag = lagging();
  if (!lag && !lagged.length) return void process.stdout.write(line);
  lagged.push({ line, at: Date.now() + (lag ? LAG_MS : 0) });
  if (!lagTimer) drainLagged();
};
/** @param {string} method @param {any} params */
const notify = (method, params) => send({ method, params });
/**
 * `FAKE_CODEX_SEEN`: a JSONL file of what Codex was handed, for the parity harness (src/core/parity/harness.js): what a
 * thread opened with (`open`: its developer instructions, the tools Filament's server listed), each prompt (`prompt`,
 * `running` where it came into a running turn), each approval's answer (`permission`), each answer to a question it put
 * to the person (`question`: `~ask`'s), each answer of Filament's tools (`answer`), what a hook said (`hook`) and each
 * hook Filament answered, whether it said anything or not (`hook-answered`). @param {string} what
 * @param {string} threadId @param {Record<string, unknown>} [extra]
 */
const seen = (what, threadId, extra = {}) => env.FAKE_CODEX_SEEN && appendFileSync(env.FAKE_CODEX_SEEN, JSON.stringify({ what, sessionId: threadId, ...extra }) + "\n");
/**
 * A tool's parameters' descriptions by their path (`tasks[].goal` for a property of an array's items).
 * @param {any} schema @param {string} [at] @param {Record<string, string>} [out] @returns {Record<string, string>}
 */
const paramsOf = (schema, at = "", out = {}) => {
  for (const [k, v] of Object.entries(schema?.properties || {})) {
    const p = at ? `${at}.${k}` : k;
    if (typeof v?.description === "string") out[p] = v.description;
    paramsOf(v, p, out);
    if (v?.items) paramsOf(v.items, `${p}[]`, out);
  }
  return out;
};
/** Filament's tools as a thread's server lists them: none where nothing is logged. @param {string | null} url */
const listedAt = async (url) => {
  if (!url || !env.FAKE_CODEX_SEEN) return [];
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/list" }) })
    .then((x) => x.json())
    .catch(() => null);
  return (r?.result?.tools || []).map((/** @type {any} */ t) => ({ name: t.name, upfront: t._meta?.["anthropic/alwaysLoad"] === true, description: t.description || "", params: paramsOf(t.inputSchema) }));
};
/**
 * What a thread's server says of itself as it connects (MCP's `instructions`), which Codex says where it describes that
 * server's tools: none where nothing is logged. @param {string | null} url @returns {Promise<string | null>}
 */
const instructionsAt = async (url) => {
  if (!url || !env.FAKE_CODEX_SEEN) return null;
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-mcp-client", version: "0.163.0" } } }) })
    .then((x) => x.json())
    .catch(() => null);
  return typeof r?.result?.instructions === "string" ? r.result.instructions : null;
};
/** A request of the fake's own, answered by Filament. @param {string} method @param {any} params */
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, (/** @type {any} */ m) => {
      if (/requestApproval$/.test(method)) seen("permission", params?.threadId, { title: params?.command ?? method, outcome: m?.result?.decision ?? null, meta: null });
      if (/requestUserInput$/.test(method)) seen("question", params?.threadId, { asked: (params?.questions || []).map((/** @type {any} */ q) => q.question).join("\n"), answer: m?.result ?? (m?.error ? { error: m.error.code } : null) });
      resolve(m);
    });
    send({ id, method, params });
  });
const tick = () => new Promise((r) => setTimeout(r, 5));
/** A switch test holds one boundary at a time and observes arrival before releasing it. @param {string} phase */
async function boundary(phase) {
  const dir = env.FAKE_CODEX_TICK_DIR;
  if (!dir) return;
  const hold = join(dir, "hold-" + phase);
  if (!existsSync(hold)) return;
  writeFileSync(join(dir, "at-" + phase), "");
  while (existsSync(hold)) await tick();
}

/** A thread let go of, answered after FAKE_CODEX_DROP_MS where that is set. @param {string} method @param {string} threadId */
const dropped = async (method, threadId) => {
  if (!env.FAKE_CODEX_DROP_MS) return;
  await new Promise((r) => setTimeout(r, Number(env.FAKE_CODEX_DROP_MS)));
  if (env.FAKE_CODEX_CALLS) appendFileSync(env.FAKE_CODEX_CALLS, JSON.stringify({ method: `${method} answered`, params: { threadId } }) + "\n");
};

// Codex reports the thread setting on open, never the served tier on completion.
/** @param {any} p */
const threadSpeed = (p) => env.FAKE_CODEX_TIERS ? { serviceTier: p.serviceTier ?? env.FAKE_CODEX_THREAD_TIER ?? null } : {};
const MODELS = [
  {
    id: "gpt-6-astra",
    model: "gpt-6-astra",
    displayName: "GPT-6-Astra",
    ...(env.FAKE_CODEX_TIERS ? {
      serviceTiers: [{ id: "priority", name: "Fast", description: "Fast mode" }],
      additionalSpeedTiers: ["fast"], defaultServiceTier: null,
    } : {}),
    description: "Latest frontier agentic coding model.",
    hidden: false,
    isDefault: true,
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["low", "medium", "high", "xhigh"].map((reasoningEffort) => ({ reasoningEffort, description: "" })),
  },
  {
    id: "gpt-5.6-terra",
    model: "gpt-5.6-terra",
    displayName: "GPT-5.6-Terra",
    ...(env.FAKE_CODEX_TIERS ? { serviceTiers: [], additionalSpeedTiers: [], defaultServiceTier: null } : {}),
    hidden: false,
    isDefault: false,
    defaultReasoningEffort: "low",
    supportedReasoningEfforts: ["low", "medium"].map((reasoningEffort) => ({ reasoningEffort, description: "" })),
  },
  { id: "codex-internal", model: "codex-internal", displayName: "Hidden", hidden: true, isDefault: false, supportedReasoningEfforts: [] },
];

/** The sandbox a thread gets for the one asked. @param {string | undefined} mode */
const sandboxOf = (mode) =>
  mode === "danger-full-access" && env.FAKE_CODEX_READONLY !== "all"
    ? { type: "dangerFullAccess" }
    : mode === "read-only" || env.FAKE_CODEX_READONLY === "1" || env.FAKE_CODEX_READONLY === "all"
      ? { type: "readOnly", networkAccess: false }
      : { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };

/** Token counts of one call. @param {number} input @param {number} cached @param {number} output */
const counts = (input, cached, output) => ({
  totalTokens: input + output,
  inputTokens: input,
  cachedInputTokens: cached,
  cacheWriteInputTokens: 0,
  outputTokens: output,
  reasoningOutputTokens: 0,
});
/** A thread's running total, the turn's first call adding to it. @type {Map<string, any>} */
const totals = new Map();
/** @param {string} threadId @param {string} turnId @param {number} input @param {number} cached @param {number} output */
function usage(threadId, turnId, input, cached, output) {
  const last = counts(input, cached, output);
  const was = totals.get(threadId) || counts(0, 0, 0);
  const total = Object.fromEntries(Object.keys(last).map((k) => [k, was[k] + last[k]]));
  totals.set(threadId, total);
  notify("thread/tokenUsage/updated", { threadId, turnId, tokenUsage: { total, last, modelContextWindow: 400000 } });
}

/** An item that starts and ends at once. @param {string} threadId @param {string} turnId @param {any} item */
function whole(threadId, turnId, item) {
  notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
  if (!(dialed(threadId, "noend") && item.type === "commandExecution")) notify("item/completed", { threadId, turnId, item });
}

/** The threads whose words are streaming: a test's tick waits for them (`ticks`). @type {Map<string, number>} */
const speaking = new Map();
/** What each thread's model said last this turn: a Stop hook's `last_assistant_message`. @type {Map<string, string>} */
const lastSaid = new Map();

/**
 * Hooks as Codex 0.163 runs them (src/adapters/agents/codex/hooks.js): those its launch flags give
 * (`-c hooks.<Event>=[{…hooks=[{type='mcp_tool',server='…',tool='…',timeout=…,input={event='…',f='${f}',…}}]}]`),
 * listed by `hooks/list` from the session's flags, untrusted, each under its key and a hash of the fake's; run only in a
 * thread whose config trusts that hash (`hooks.state`), each a call of its tool on the thread's server of that name, its
 * input `${field}` filled from the event's whole input, its JSON type kept. Its answer is checked as Codex checks it —
 * a key Codex does not take fails the hook, whose answer then counts for nothing (`seen` "hook" with `invalid`) — and
 * Codex acts on it: before a call, a refusal keeps it from running; after one, a block's reason stands in its result's
 * place and the hook's words reach the model after it; as its turn would end, a block goes on with its reason as a hook
 * prompt, the next Stop's `stop_hook_active` true. FAKE_CODEX_HOOKS=0: a Codex that takes no hooks (`hooks/list`
 * refused, as before them).
 * @type {Map<string, { tool: string, server: string, matcher: string | null, timeout: number, input: Record<string, string> }>}
 */
const flagHooks = new Map();
for (let i = 2; i < process.argv.length - 1; i++) {
  const m = process.argv[i] === "-c" ? /^hooks\.(\w+)=(.*)$/s.exec(process.argv[i + 1]) : null;
  if (!m || m[1] === "state") continue;
  const field = (/** @type {string} */ k) => new RegExp(`${k}='([^']*)'`).exec(m[2])?.[1] ?? null;
  // Its input table, each value a field's `${name}` or plain words: a `}` of a `${…}` is no end of the table.
  const body = /input=\{((?:\$\{\w+\}|[^{}])*)\}/.exec(m[2])?.[1] || "";
  const input = Object.fromEntries(body.split(",").map((kv) => /^(\w+)='([^']*)'$/.exec(kv.trim())).filter((x) => !!x).map((x) => [x[1], x[2]]));
  const tool = field("tool");
  const server = field("server");
  if (tool && server && field("type") === "mcp_tool") flagHooks.set(m[1], { tool, server, matcher: field("matcher"), timeout: Number(/timeout=(\d+)/.exec(m[2])?.[1] || 600), input });
}
// FAKE_CODEX_HOOKS=refuse: a Codex that will not start with hooks among its flags, as one too old for them refuses a key
// it does not know.
if (env.FAKE_CODEX_HOOKS === "refuse" && flagHooks.size) {
  process.stderr.write("Error: unknown configuration key `hooks`\n");
  process.exit(1);
}
/** A hook's key and its hash, as Codex lists one of its session's flags. @param {string} event */
const hookKey = (event) => `C:\\<session-flags>\\config.toml:${event.replace(/[A-Z]/g, (c, i) => (i ? "_" : "") + c.toLowerCase())}:0:0`;
const hookHash = (/** @type {string} */ event) => `sha256:fake-${event}-${flagHooks.get(event)?.tool}`;
/** The events whose hooks a thread's config trusts by their hash. @param {any} config @returns {Set<string>} */
const trustedIn = (config) => new Set([...flagHooks.keys()].filter((e) => config?.["hooks.state"]?.[hookKey(e)]?.trusted_hash === hookHash(e)));
/** What Codex takes of a hook's answer, by its event: a key past these fails the hook. */
const TAKES = /** @type {Record<string, { top: string[], specific?: string[] }>} */ ({
  PreToolUse: { top: ["hookSpecificOutput"], specific: ["hookEventName", "permissionDecision", "permissionDecisionReason", "updatedInput"] },
  PostToolUse: { top: ["decision", "reason", "hookSpecificOutput"], specific: ["hookEventName", "additionalContext"] },
  Stop: { top: ["decision", "reason"] },
  PreCompact: { top: [] },
});
/** Whether Codex takes a hook's answer. @param {string} event @param {any} out */
const takes = (event, out) => {
  const t = TAKES[event];
  if (!t || !out || typeof out !== "object" || Array.isArray(out)) return false;
  if (Object.keys(out).some((k) => !t.top.includes(k))) return false;
  if (out.decision !== undefined && out.decision !== "block") return false;
  const s = out.hookSpecificOutput;
  if (s !== undefined && (!t.specific || typeof s !== "object" || Object.keys(s).some((k) => !t.specific?.includes(k)))) return false;
  // A rewrite, `allow` with the input, taken together alone (codex-rs hooks output_parser.rs).
  const rewrite = s?.updatedInput !== undefined;
  if (rewrite || s?.permissionDecision === "allow") return s?.permissionDecision === "allow" && rewrite && !!s.updatedInput && typeof s.updatedInput === "object" && !Array.isArray(s.updatedInput);
  return s?.permissionDecision === undefined || s.permissionDecision === "deny";
};
/**
 * One of the thread's hooks run, where its config trusts it: its answer as Codex takes it, null for none.
 * @param {string} threadId @param {string} turnId @param {string} event @param {Record<string, unknown>} fields
 */
async function hook(threadId, turnId, event, fields) {
  const t = threads.get(threadId);
  const h = flagHooks.get(event);
  if (!h || !t?.hooks?.has(event) || !t.mcpUrl || h.server !== "filament") return null;
  /** @type {Record<string, unknown>} */
  const full = { session_id: dialed(threadId, "strangerhooks") ? "thr_stranger" : threadId, turn_id: turnId, cwd: t.cwd, hook_event_name: event, model: "gpt-6-astra", permission_mode: "default", ...fields };
  const args = Object.fromEntries(Object.entries(h.input).map(([k, v]) => [k, /^\$\{(\w+)\}$/.test(v) ? (full[v.slice(2, -1)] ?? null) : v]));
  const r = await fetch(t.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: h.tool, arguments: args } }) })
    .then((x) => x.json())
    .catch(() => null);
  /** @type {any} */
  let out = null;
  try {
    out = JSON.parse((r?.result?.content || []).map((/** @type {any} */ c) => c.text).join(""));
  } catch {
    out = null;
  }
  if (!takes(event, out)) {
    seen("hook", threadId, { event, text: "", invalid: true, answer: out ?? r?.error ?? null });
    return null;
  }
  const text = out.hookSpecificOutput?.additionalContext ?? out.hookSpecificOutput?.permissionDecisionReason ?? out.reason ?? "";
  const rewrite = out.hookSpecificOutput?.updatedInput;
  if (text || out.decision || rewrite) seen("hook", threadId, { event, text: String(text), ...(out.decision ? { decision: out.decision } : {}), ...(rewrite ? { rewrite } : {}), ...(fields.tool_name ? { tool: fields.tool_name } : {}) });
  seen("hook-answered", threadId, { event, said: !!(text || out.decision || rewrite), ...(fields.tool_name ? { tool: fields.tool_name } : {}) });
  return out;
}
/** What the thread's model heard, for a summary of it. @param {string} threadId @param {string} text */
const heardBy = (threadId, text) => {
  const t = threads.get(threadId);
  if (t) {
    t.heard = [...(t.heard || []), text];
    persist(t);
  }
};
/**
 * One of Codex's own calls, with its hooks around it: refused before it runs (`refused`, the reason its model reads as
 * the call's result), else run (`run` gives its result as the hook after it reads it), then the hook's block standing in
 * its result's place (`result`) and its words for the model after the call (`context`). A hook's rewrite (`allow` with
 * `updatedInput`) runs as given: `run` is handed the input to run, the model's or the rewrite, and so is the hook after it
 * (Codex 0.163: the parity probe's `hookRewrite`).
 * @param {string} threadId @param {string} turnId @param {{ id: string, tool: string, input: unknown }} call
 * @param {(input: any) => Promise<unknown>} run
 * @returns {Promise<{ refused?: string, result?: string, context?: string }>}
 */
/** A command that echoes `out`, as one of the turn's calls. @param {string} threadId @param {string} turnId @param {string} id @param {string} out */
const echoed = (threadId, turnId, id, out) =>
  called(threadId, turnId, { id, tool: "Bash", input: { command: `echo ${out}` } }, async () => {
    whole(threadId, turnId, { type: "commandExecution", id, command: `echo ${out}`, cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: `echo ${out}` }], aggregatedOutput: `${out}\n`, exitCode: 0, durationMs: 2 });
    return `${out}\n`;
  });

async function called(threadId, turnId, { id, tool, input }, run, o = {}) {
  calling.set(threadId, (calling.get(threadId) || 0) + 1);
  try {
    return await callOnce(threadId, turnId, { id, tool, input }, run, o);
  } finally {
    calling.set(threadId, (calling.get(threadId) || 1) - 1);
  }
}
/** The calls of each thread under way, their hooks among them: its turn ends after them (`end`). @type {Map<string, number>} */
const calling = new Map();
/**
 * The files a patch changes, as its headers name them, in a file change's words: its text, or a command with it in a
 * heredoc. @param {string} patch
 */
const changesOf = (patch) =>
  [...patch.matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gm)].map(([, kind, path]) => ({ path: path.trim(), kind: kind === "Update" ? { type: "update", move_path: null } : { type: kind.toLowerCase() }, diff: kind === "Delete" ? "" : "@@ -1 +1 @@\n-a\n+b\n" }));
/** What a call's `run` gives for one that failed, which runs no hook after it (`callOnce`). */
const FAILED = Symbol("failed");
/**
 * `called`'s call. `noPost`: a call Codex runs no hook after — a patch its shell ran, which it applied itself (codex-rs
 * exec_command.rs: no hook command for it).
 * @param {string} threadId @param {string} turnId @param {{ id: string, tool: string, input: unknown }} call @param {(input: any) => Promise<unknown>} run @param {{ noPost?: boolean }} [o]
 */
async function callOnce(threadId, turnId, { id, tool, input }, run, o = {}) {
  const pre = await hook(threadId, turnId, "PreToolUse", { tool_name: tool, tool_input: input, tool_use_id: id });
  if (pre?.hookSpecificOutput?.permissionDecision === "deny") {
    const refused = String(pre.hookSpecificOutput.permissionDecisionReason || "");
    heardBy(threadId, `blocked:${refused}`);
    return { refused };
  }
  const rewrite = pre?.hookSpecificOutput?.permissionDecision === "allow" ? pre.hookSpecificOutput.updatedInput : undefined;
  const runs = rewrite && typeof rewrite === "object" ? rewrite : input;
  const at = { tool_name: tool, tool_input: runs, tool_use_id: id };
  const response = await run(runs);
  // A call that failed — one its approval declined among them — runs no hook after it: Codex runs that one only on a
  // call's success (codex-rs tools/registry.rs, 0.163).
  if (response === FAILED || o.noPost) return {};
  const post = await hook(threadId, turnId, "PostToolUse", { ...at, tool_response: response });
  const result = post?.decision === "block" ? String(post.reason || "") : undefined;
  const context = post?.hookSpecificOutput?.additionalContext || undefined;
  if (result !== undefined) heardBy(threadId, `result:${result}`);
  if (context) heardBy(threadId, context);
  return { ...(result !== undefined ? { result } : {}), ...(context ? { context } : {}) };
}
/**
 * The hooks as the turn would end: a block goes on with its reason as a hook prompt, which the model answers
 * (`went on:<reason>`), and the next Stop says so (`stop_hook_active`) — four at most. Words steered into the turn
 * while a Stop hook runs wait for its answer, then reach the model within the turn (`heard:<words>`), and Stop runs
 * again: Codex 0.163, the parity probe's `lateSteer`.
 * @param {string} threadId @param {string} turnId
 */
async function stopHooks(threadId, turnId) {
  let active = false;
  const turn = running.get(threadId);
  for (let i = 0; i < 4; i++) {
    /** @type {string[]} */
    const steered = [];
    const own = turn?.onSteer;
    if (turn) Object.assign(turn, { onSteer: (/** @type {string} */ words) => void steered.push(words), stopping: true });
    /** @type {any} */
    let out;
    try {
      out = await hook(threadId, turnId, "Stop", { stop_hook_active: active, last_assistant_message: lastSaid.get(threadId) ?? null });
    } finally {
      if (turn) Object.assign(turn, { onSteer: own, stopping: false });
    }
    const blocked = out?.decision === "block";
    if (!blocked && !steered.length) return;
    const reason = String(out?.reason || "");
    if (blocked) {
      whole(threadId, turnId, { type: "hookPrompt", id: `hp_${randomUUID().slice(0, 8)}`, fragments: [{ text: reason, hookRunId: `stop:${i}` }] });
      heardBy(threadId, reason);
    }
    for (const words of steered) heardBy(threadId, words);
    await say(threadId, turnId, [blocked ? `went on:${reason}` : "", ...steered.map((w) => `heard:${w}`)].filter(Boolean).join("\n"));
    if (blocked) active = true;
  }
}

/** The most deltas words are streamed in: a long answer said back (a part of a kept one, 36,000 characters) in 12-character
 * deltas a timer tick apart took 47 s on Windows. */
const MOST_DELTAS = 200;

/** Words, streamed: 12 characters a delta, or as many more as keep them within MOST_DELTAS. @param {string} threadId @param {string} turnId @param {string} text */
async function say(threadId, turnId, text) {
  const id = `msg_${randomUUID().slice(0, 8)}`;
  speaking.set(threadId, (speaking.get(threadId) || 0) + 1);
  notify("item/started", { threadId, turnId, item: { type: "agentMessage", id, text: "" } });
  const size = Math.max(12, Math.ceil(text.length / MOST_DELTAS));
  for (const part of text.match(new RegExp(`.{1,${size}}`, "gs")) || []) {
    notify("item/agentMessage/delta", { threadId, turnId, itemId: id, delta: part });
    if (!dialed(threadId, "finishnow")) await tick();
  }
  notify("item/completed", { threadId, turnId, item: { type: "agentMessage", id, text, phase: "final_answer" } });
  speaking.set(threadId, (speaking.get(threadId) || 1) - 1);
  lastSaid.set(threadId, text);
}

/**
 * FAKE_CODEX_TICK_DIR: the turn's next step, when the test says so — a file `tick` there is a command Codex runs and
 * ends at once, while the turn runs: words that wait in Filament for the agent's next call go then (HarnessV4_Tasks C34).
 * @param {string} threadId @param {string} turnId
 */
function ticks(threadId, turnId) {
  const dir = process.env.FAKE_CODEX_TICK_DIR;
  if (!dir) return;
  let k = 0;
  let busy = false;
  const ticker = setInterval(() => {
    if (running.get(threadId)?.id !== turnId) return clearInterval(ticker);
    const f = join(dir, "tick");
    // Between its words, as an agent's next call comes: one at a time, its hooks around it.
    if (busy || !existsSync(f) || speaking.get(threadId)) return;
    rmSync(f, { force: true });
    busy = true;
    const cmd = "true";
    void command(threadId, turnId, { type: "commandExecution", id: `tick_${++k}`, command: cmd, cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: cmd }], aggregatedOutput: "", exitCode: 0, durationMs: 1 }).finally(() => (busy = false));
  }, 20);
}

/**
 * A command of the model's, run as Codex runs one: its hooks around it (`called`), its output what its hook after it is
 * handed; words that hook gave its model are answered as words steered into its turn are (`onSteer`). A command its hook
 * rewrote runs, and its item says, as rewritten.
 * @param {string} threadId @param {string} turnId @param {any} item
 */
async function command(threadId, turnId, item) {
  const ran = (/** @type {any} */ given) => (given?.command && given.command !== item.command ? { ...item, command: given.command, commandActions: [{ type: "unknown", command: given.command }] } : item);
  const h = await called(threadId, turnId, { id: item.id, tool: "Bash", input: { command: item.command } }, async (given) => {
    const step = ran(given);
    if (item.id.startsWith("tick_") && env.FAKE_CODEX_TICK_DIR && existsSync(join(env.FAKE_CODEX_TICK_DIR, "hold-tool"))) {
      notify("item/started", { threadId, turnId, item: { ...step, status: "inProgress" } });
      await boundary("tool");
      notify("item/completed", { threadId, turnId, item: step });
      await boundary("hook");
    } else whole(threadId, turnId, step);
    return String(item.aggregatedOutput || "");
  });
  if (h.context) running.get(threadId)?.onSteer?.(h.context);
  return h;
}

/** Until no call of the thread is under way. @param {string} threadId */
async function idle(threadId) {
  while (calling.get(threadId)) await tick();
}

/**
 * The end of a turn: a completed one's Stop hooks first, where its thread trusts them, which may keep it going.
 * @param {string} threadId @param {string} turnId @param {string} status @param {any} [error]
 */
function end(threadId, turnId, status, error = null) {
  const over = () => {
    running.delete(threadId);
    if (history && status === "interrupted") seen(status, threadId);
    notify("turn/completed", { threadId, turn: { id: turnId, status, error, items: [] } });
    turnDials.delete(threadId);
  };
  // Never in the middle of a call: a call under way, its hooks with it, ends first, as Codex's turn ends only between them.
  if (status === "completed" && threads.get(threadId)?.hooks?.has("Stop")) return idle(threadId).then(() => stopHooks(threadId, turnId)).then(over);
  over();
}

/** Codex compacting a thread when asked. @param {string} threadId @param {string} turnId */
async function compactThread(threadId, turnId) {
  /** @type {{ id: string, onInterrupt: (() => void) | null }} */
  const turn = { id: turnId, onInterrupt: null };
  running.set(threadId, turn);
  notify("turn/started", { threadId, turn: { id: turnId, status: "inProgress", items: [] } });
  const gate = env.FAKE_CODEX_COMPACT_GATE;
  if (gate) {
    let stopped = false;
    turn.onInterrupt = () => (stopped = true);
    while (!existsSync(gate) && !stopped) await tick();
    if (stopped) return end(threadId, turnId, "interrupted");
    turn.onInterrupt = null;
  }
  if (env.FAKE_CODEX_COMPACT === "fail") {
    const error = { message: "stream disconnected before completion: the compaction's request failed", codexErrorInfo: "other", additionalDetails: null };
    notify("error", { threadId, turnId, error, willRetry: false });
    return end(threadId, turnId, "failed", error);
  }
  await hook(threadId, turnId, "PreCompact", { trigger: "manual" });
  whole(threadId, turnId, { type: "contextCompaction", id: `cmp_${randomUUID().slice(0, 8)}` });
  notify("thread/compacted", { threadId, turnId });
  usage(threadId, turnId, 120000, 118000, 2400);
  // Its own count of what the thread holds now, as Codex says it once it has compacted: no model call's, so neither
  // input nor output. FAKE_CODEX_COMPACT_HELD=0: a Codex that says none.
  const held = Number(env.FAKE_CODEX_COMPACT_HELD ?? 18000);
  if (held > 0) notify("thread/tokenUsage/updated", { threadId, turnId, tokenUsage: { total: totals.get(threadId), last: { ...counts(0, 0, 0), totalTokens: held }, modelContextWindow: 400000 } });
  const thread = threads.get(threadId);
  if (thread) thread.heard = [`[compacted: ${(thread.heard || []).join(" | ")}]`];
  persist(thread);
  end(threadId, turnId, "completed");
}

let mcpCalls = 0;
/**
 * `~mcpcall <tool> <json>`: a call of one of Filament's own tools over the MCP server its thread was given (its config's
 * `mcp_servers.filament`), as Codex makes one — an `mcpToolCall` item —, its answer said back: `mcp:<text>`,
 * `mcp:error:<text>` for a call it refused, `mcperr:<why>` where none answered. With `~clocked`, under Codex's own
 * clock on a call, as `~servercall`'s, Filament's entry's `tool_timeout_sec` lifting it.
 * @param {string} threadId @param {string} turnId @param {string} text
 */
async function mcpCall(threadId, turnId, text) {
  const asked = /~mcpcall (\S+) (\{.*\})/.exec(text);
  if (!asked) return;
  const url = threads.get(threadId)?.mcpUrl;
  const args = JSON.parse(asked[2]);
  const item = { type: "mcpToolCall", id: `mcp_${++mcpCalls}`, server: "filament", tool: asked[1], arguments: args, result: null, error: null, durationMs: null };
  /** @type {string} */
  let answer = "";
  // Its hooks around it, as Codex runs them around an MCP server's tool (`mcp__<server>__<tool>`, the result whole).
  // A call its hook rewrote goes with the rewrite as its arguments (codex-rs mcp.rs `with_updated_hook_input`).
  const hooked = await called(threadId, turnId, { id: item.id, tool: `mcp__filament__${asked[1]}`, input: args }, async (/** @type {any} */ given) => {
    const sent = given && typeof given === "object" ? given : args;
    Object.assign(item, { arguments: sent });
    notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
    // The call goes out a moment after its item started, as Codex's does: the two reach Filament by two ways.
    await new Promise((r) => setTimeout(r, 50));
    const clock = /~clocked\b/.test(text) ? playedClock(env) : null;
    /** @type {any} */
    let played = null;
    const r = url
      ? clock
        ? await clockedAsk(url, "tools/call", { name: asked[1], arguments: sent }, clock, { liftedS: Number(threads.get(threadId)?.servers?.filament?.tool_timeout_sec) || null }).then((x) => ((played = x.played), x.answer))
        : await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: asked[1], arguments: sent } }) })
            .then((x) => x.json())
            .catch((e) => ({ error: { message: e.message } }))
      : { error: { message: "no MCP server" } };
    const words = (r.result?.content || []).map((/** @type {any} */ c) => c.text).join("");
    answer = r.error ? `mcperr:${r.error.message}` : `mcp:${r.result?.isError ? "error:" : ""}${words}`;
    seen("answer", threadId, { tool: asked[1], text: words, error: r.error?.message ?? null, ...(played ? { played } : {}) });
    const done = r.error || r.result?.isError ? { status: "failed", error: { message: r.error?.message || words } } : { status: "completed", result: { content: r.result.content, structuredContent: null } };
    notify("item/completed", { threadId, turnId, item: { ...item, ...done, durationMs: 5 } });
    return r.result ?? { error: r.error?.message ?? null };
  });
  if (hooked.refused !== undefined) answer = `refused:${hooked.refused}`;
  else if (hooked.result !== undefined) answer = `mcp:${hooked.result}`;
  await say(threadId, turnId, hooked.context ? `${answer}\ncontext:${hooked.context}` : answer);
}

/**
 * An MCP server over HTTP as Codex's client reaches one: initialized, its session then named on each request. → its
 * requests, each answered whole. @param {string} url
 */
const overHttp = async (url) => {
  const post = (/** @type {any} */ m, /** @type {Record<string, string>} */ head = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...head }, body: JSON.stringify(m) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-mcp-client", version: "0.163.0" } } });
  await init.text();
  const session = init.headers.get("mcp-session-id");
  const head = session ? { "mcp-session-id": session } : {};
  await (await post({ jsonrpc: "2.0", method: "notifications/initialized" }, head)).text();
  let id = 1;
  return (/** @type {string} */ method, /** @type {any} */ params) => post({ jsonrpc: "2.0", id: ++id, method, params }, head).then((r) => r.json());
};
/**
 * An MCP server over stdio as Codex starts one from its entry: the handshake, one request, then its input closed. → the
 * request's answer, or `{ error }` where none came. @param {any} entry @param {string} method @param {any} params
 * @returns {Promise<any>}
 */
const overStdio = (entry, method, params) =>
  new Promise((resolve) => {
    const child = spawn(String(entry.command), Array.isArray(entry.args) ? entry.args.map(String) : [], { env: { ...process.env, ...(entry.env || {}) }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    let buf = "";
    let done = false;
    const end = (/** @type {any} */ r) => {
      if (done) return;
      done = true;
      child.stdin.end();
      resolve(r);
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id === 1) {
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })}\n`);
        } else if (msg.id === 2) end(msg);
      }
    });
    child.on("error", (e) => end({ error: { message: e.message } }));
    child.on("close", () => end({ error: { message: "the server closed with no answer" } }));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-mcp-client", version: "0.163.0" } } })}\n`);
  });
/** One request of a server of the thread's config, over its entry's transport. @param {any} entry @param {string} method @param {any} params */
const askServer = (entry, method, params) =>
  entry?.url ? overHttp(String(entry.url)).then((ask) => ask(method, params)).catch((e) => ({ error: { message: e.message } })) : entry?.command ? overStdio(entry, method, params) : Promise.resolve({ error: { message: "no such server" } });
/** The keys of a server's entry that say how Codex treats it, none that carries an address, a secret or its program. */
const ENTRY_KEYS = ["omit_tools_from", "tool_timeout_sec", "startup_timeout_sec", "default_tools_approval_mode", "enabled_tools", "disabled_tools", "required", "tool_input_schema_max_bytes"];
/**
 * `FAKE_CODEX_SERVED`: each MCP server of a thread's config (`mcp_servers.<name>`), listed as Codex's client lists it —
 * Filament's own, and each of the chat's at Filament's door — and logged whole (`served`: each tool's name, words, schema
 * and up-front mark, and the entry's keys that say how Codex treats it, ENTRY_KEYS). What Codex puts before its model of
 * them is the parity harness's to play from its probed limits (core/model-tools.js, s6 g-contract). Filament's own
 * carries its address, whose token names what Filament holds of its tools for the thread.
 * @param {any} config
 */
const servedOf = (config) =>
  Promise.all(
    Object.entries(config || {})
      .filter(([k, v]) => /^mcp_servers\.[^.]+$/.test(k) && v && typeof v === "object")
      .map(async ([k, /** @type {any} */ entry]) => {
        const r = await askServer(entry, "tools/list", {});
        const tools = Array.isArray(r?.result?.tools) ? r.result.tools : null;
        return {
          name: k.slice(12),
          transport: entry.url ? "http" : "stdio",
          entry: Object.fromEntries(ENTRY_KEYS.filter((key) => key in entry).map((key) => [key, entry[key]])),
          ...(k === "mcp_servers.filament" && entry.url ? { address: String(entry.url) } : {}),
          tools: tools && tools.map((/** @type {any} */ t) => ({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema ?? null, alwaysLoad: t._meta?.["anthropic/alwaysLoad"] === true })),
          ...(tools ? {} : { problem: r?.error?.message || "no tool list" }),
        };
      }),
  );
/**
 * `~servercall <server> <tool> <json>`: a call of a tool of one of the chat's servers its thread was given, as Codex
 * makes one — an `mcpToolCall` item —, its answer logged whole (`served-answer`) for the parity harness to read as Codex
 * hands it to its model (core/model-tools.js `modelReads`), and said back by its length: `served:<characters>`, or
 * `served:error:<why>`. With `~clocked`, under Codex's own clock on a call (agent-clock.mjs, FAKE_CALL_CLOCK): its
 * progress taken as a stream, ended where the clock ends it — the server's entry's `tool_timeout_sec` where it lifts it —,
 * what the clock saw logged beside the answer (`played`).
 * @param {string} threadId @param {string} turnId @param {string} text
 */
async function serverCall(threadId, turnId, text) {
  const asked = /~servercall (\S+) (\S+) (\{.*\})/.exec(text);
  if (!asked) return say(threadId, turnId, "served:error:no call");
  const [, server, tool, json] = asked;
  const args = JSON.parse(json);
  const item = { type: "mcpToolCall", id: `mcp_${++mcpCalls}`, server, tool, arguments: args, result: null, error: null, durationMs: null };
  notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
  const entry = threads.get(threadId)?.servers?.[server];
  const clock = /~clocked\b/.test(text) ? playedClock(env) : null;
  /** @type {any} */
  let played = null;
  const r = clock && entry?.url ? await clockedAsk(String(entry.url), "tools/call", { name: tool, arguments: args }, clock, { open: true, liftedS: Number(entry.tool_timeout_sec) || null }).then((x) => ((played = x.played), x.answer)) : await askServer(entry, "tools/call", { name: tool, arguments: args });
  const words = (r.result?.content || []).map((/** @type {any} */ c) => c.text ?? "").join("");
  seen("served-answer", threadId, { server, tool, text: words, error: r.error?.message ?? null, ...(played ? { played } : {}) });
  const done = r.error || r.result?.isError ? { status: "failed", error: { message: r.error?.message || words } } : { status: "completed", result: { content: r.result.content, structuredContent: null } };
  notify("item/completed", { threadId, turnId, item: { ...item, ...done, durationMs: 5 } });
  await say(threadId, turnId, r.error ? `served:error:${r.error.message}` : `served:${words.length}`);
}

/** @param {string} threadId @param {string} turnId @param {string} text */
async function play(threadId, turnId, text) {
  const dials = DIALS.filter((d) => new RegExp(`~${d}\\b`).test(text));
  if (dials.length) turnDials.set(threadId, new Set(dials));
  notify("turn/started", { threadId, turn: { id: turnId, status: "inProgress", items: [] } });
  // A Stop hook names the turn's own last message, none where its model said nothing this turn.
  lastSaid.delete(threadId);
  if (text.startsWith("[Filament: this conversation has reached its compaction line.")) {
    if (env.FAKE_CODEX_SUMMARY_TRIES === "1") {
      const item = { type: "commandExecution", id: "cmd_sum", command: "touch notes.md", cwd: ".", commandActions: [{ type: "unknown", command: "touch notes.md" }] };
      notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
      const answer = await ask("item/commandExecution/requestApproval", { threadId, turnId, itemId: item.id, command: item.command, cwd: ".", commandActions: item.commandActions, startedAtMs: Date.now() });
      notify("item/completed", { threadId, turnId, item: { ...item, status: answer?.result?.decision === "accept" ? "completed" : "declined" } });
    }
    const gate = env.FAKE_CODEX_SUMMARY_GATE;
    if (gate) while (!existsSync(gate)) await tick();
    usage(threadId, turnId, 40, 900, 30);
    await say(threadId, turnId, `<analysis>Going through it.</analysis>\n<summary>The thread heard: ${(threads.get(threadId)?.heard || []).slice(0, -1).join(" | ")}</summary>`);
    return end(threadId, turnId, "completed");
  }
  // A fork that weighs the person's message beside its thread's running turn (k16, steer-fork.js CODER_STEER_FORK_NOTE):
  // it says what it was forked with and heard (`weigh fork`), then its verdict, a message of its own: a question's
  // (`~asks`), more work's (`~more`), else a correction. Read from the thread's cache, as a fork of it is.
  const sideQuestion = text.startsWith("Answer this side question using the conversation so far.");
  if (sideQuestion || text.startsWith("[Filament: from here on you are a fork of the agent whose conversation is above: a copy")) {
    const message = text.slice(text.lastIndexOf("\n\n") + 2);
    const t = threads.get(threadId);
    // Filament's tools as the fork's own address lists them, as Codex lists a forked thread's servers anew.
    seen(sideQuestion ? "side fork" : "weigh fork", threadId, { heard: (t?.heard || []).slice(0, -1), message, mcpUrl: t?.mcpUrl ?? null, hooks: [...(t?.hooks || [])], ephemeral: t?.ephemeral === true, tools: await listedAt(t?.mcpUrl ?? null) });
    if (sideQuestion && /~reroute\b/.test(message)) notify("model/rerouted", { threadId, turnId, fromModel: "gpt-6-astra", toModel: "gpt-6-nano", reason: "capacity" });
    // `~forktries`: it first runs a command that asks approval, then calls Filament's tasks and recall over its own MCP
    // address, and says each answer (`fork tried`).
    if (/~forktries\b/.test(message)) {
      const item = { type: "commandExecution", id: "wf_rm", command: "rm -rf build", cwd: ".", commandActions: [{ type: "unknown", command: "rm -rf build" }] };
      notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
      const answer = await ask("item/commandExecution/requestApproval", { threadId, turnId, itemId: item.id, command: item.command, cwd: ".", commandActions: item.commandActions, startedAtMs: Date.now() });
      notify("item/completed", { threadId, turnId, item: { ...item, status: answer?.result?.decision === "accept" ? "completed" : "declined" } });
      /** @param {string} name @param {any} args */
      const mcp = (name, args) => (t?.mcpUrl ? fetch(t.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }) }).then((x) => x.json()).catch((e) => ({ error: { message: e.message } })) : Promise.resolve(null));
      /** @param {any} r */
      const said = (r) => (r?.result?.content || []).map((/** @type {any} */ c) => c.text).join("") || r?.error?.message || null;
      const tasks = await mcp("tasks", { action: "show" });
      const recall = await mcp("filament_recall", {});
      seen("fork tried", threadId, { approval: answer?.result?.decision ?? null, tasks: said(tasks), recall: said(recall), recallError: recall?.result?.isError === true });
    }
    usage(threadId, turnId, 30, 9000, 40);
    await say(
      threadId,
      turnId,
      sideQuestion ? "The answer on the side." : /~asks\b/.test(message)
        ? "Verdict: question\nThe docs folder has three files.\nLetter: The person asked what the docs folder holds; it changes nothing of your work."
        : /~more\b/.test(message)
          ? 'Verdict: work\n```json\n[{"id": "docs", "name": "Read the docs folder"}]\n```\nLetter: The person wants the docs read too: take them after this.'
          : "Verdict: correction",
    );
    return end(threadId, turnId, "completed");
  }
  const script = /~([a-z-]+)/.exec(text)?.[1] || "";
  // A thread a `~nextfails` turn marked: this turn fails on the plan's usage limit, saying nothing and spending nothing.
  const marked = threads.get(threadId);
  if (script === "summary-refused") {
    usage(threadId, turnId, 1400, 1000, 50);
    return end(threadId, turnId, "failed", { message: "Declined", codexErrorInfo: "misalignmentPolicyViolation" });
  }
  if (marked?.failNext) {
    marked.failNext = false;
    const error = { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null };
    notify("error", { threadId, turnId, error, willRetry: false });
    return end(threadId, turnId, "failed", error);
  }
  if (script === "nextfails" && marked) marked.failNext = true;
  if (script === "reroute") notify("model/rerouted", { threadId, turnId, fromModel: "gpt-6-astra", toModel: "gpt-6-nano", reason: "capacity" });
  if (script === "servercall") {
    await serverCall(threadId, turnId, text);
    return end(threadId, turnId, "completed");
  }
  if (script === "mcpcall") {
    await mcpCall(threadId, turnId, text);
    // `~thenshell <command>`, on a line of its own: a command after the call, its hooks around it, said back as
    // `~shell`'s is (`refused:<reason>`, else `ran`).
    const then = /^~thenshell (.+)$/m.exec(text)?.[1]?.trim();
    if (then) {
      const h = await command(threadId, turnId, { type: "commandExecution", id: `then_${randomUUID().slice(0, 6)}`, command: then, cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: then }], aggregatedOutput: "", exitCode: 0, durationMs: 2 });
      await say(threadId, turnId, h.refused !== undefined ? `refused:${h.refused}` : "ran");
    }
    return end(threadId, turnId, "completed");
  }
  if (env.FAKE_CODEX_FAIL_QUIET === "busy") {
    const error = { message: "Overloaded", codexErrorInfo: "serverOverloaded", additionalDetails: null };
    notify("error", { threadId, turnId, error, willRetry: false });
    return end(threadId, turnId, "failed", error);
  }
  if (env.FAKE_CODEX_FAIL_QUIET === "1" || (env.FAKE_CODEX_FAIL_QUIET === "marked" && text.includes("~quota-here"))) {
    usage(threadId, turnId, 1400, 1000, 50);
    const error = { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null };
    notify("error", { threadId, turnId, error, willRetry: false });
    return end(threadId, turnId, "failed", error);
  }
  if (env.FAKE_CODEX_OVERFLOW_SEEDED === "1" && threads.get(threadId)?.injected) {
    const error = { message: "Codex ran out of room in the model's context window.", codexErrorInfo: "contextWindowExceeded", additionalDetails: null };
    notify("error", { threadId, turnId, error, willRetry: false });
    return end(threadId, turnId, "failed", error);
  }
  if (script === "work") {
    const r = "rsn_1";
    notify("item/started", { threadId, turnId, item: { type: "reasoning", id: r, summary: [], content: [] } });
    notify("item/reasoning/summaryTextDelta", { threadId, turnId, itemId: r, delta: "Reading the file", summaryIndex: 0 });
    notify("item/completed", { threadId, turnId, item: { type: "reasoning", id: r, summary: ["Reading the file"], content: [] } });
    // Its commands with their hooks around them, as Codex runs its shell's (`Bash` to its hooks).
    await called(threadId, turnId, { id: "cmd_read", tool: "Bash", input: { command: "cat notes.txt" } }, async () => {
      whole(threadId, turnId, {
        type: "commandExecution",
        id: "cmd_read",
        command: "cat notes.txt",
        cwd: ".",
        status: "completed",
        commandActions: [{ type: "read", command: "cat notes.txt", name: "notes.txt", path: "notes.txt" }],
        aggregatedOutput: "hello\n",
        exitCode: 0,
        durationMs: 3,
      });
      return "hello\n";
    });
    await called(threadId, turnId, { id: "cmd_run", tool: "Bash", input: { command: "npm test" } }, async () => {
      notify("item/started", { threadId, turnId, item: { type: "commandExecution", id: "cmd_run", command: "npm test", cwd: ".", status: "inProgress", commandActions: [{ type: "unknown", command: "npm test" }] } });
      notify("item/commandExecution/outputDelta", { threadId, turnId, itemId: "cmd_run", delta: "ok 1\n" });
      notify("item/commandExecution/outputDelta", { threadId, turnId, itemId: "cmd_run", delta: "ok 2\n" });
      notify("item/completed", { threadId, turnId, item: { type: "commandExecution", id: "cmd_run", command: "npm test", cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: "npm test" }], aggregatedOutput: "ok 1\nok 2\n", exitCode: 0, durationMs: 40 } });
      return "ok 1\nok 2\n";
    });
    const changes = [{ path: "notes.txt", kind: { type: "update", move_path: null }, diff: "@@ -1 +1,2 @@\n hello\n+world\n" }];
    notify("item/started", { threadId, turnId, item: { type: "fileChange", id: "patch_1", changes, status: "inProgress" } });
    notify("item/completed", { threadId, turnId, item: { type: "fileChange", id: "patch_1", changes, status: "completed" } });
    notify("turn/plan/updated", { threadId, turnId, explanation: null, plan: [{ step: "Read notes", status: "completed" }, { step: "Add a line", status: "inProgress" }] });
    usage(threadId, turnId, 1200, 1000, 40);
    usage(threadId, turnId, 1500, 1200, 30);
    await say(threadId, turnId, "Added a line to notes.txt.");
    return end(threadId, turnId, "completed");
  }
  if (script === "search-results") {
    const search = { type: "search", query: "elm", path: "src" };
    for (const [id, cmd, aggregatedOutput, exitCode] of /** @type {[string, string, string, number][]} */ ([
      ["empty", "rg elm src", "", 1],
      ["limited", 'powershell.exe -Command "rg -n elm src | Select-Object -First 1"', "a:4:elm\n", 1],
      ["broken", "rg elm missing", "rg: missing: no such file", 2],
      ["test", "npm test", "Assertion failed", 1],
    ])) {
      await command(threadId, turnId, { type: "commandExecution", id, command: cmd, cwd: ".", status: "failed",
        commandActions: [{ ...(id === "empty" || id === "broken" ? search : { type: "unknown" }), command: cmd }],
        aggregatedOutput, exitCode, durationMs: 3 });
    }
    await say(threadId, turnId, "Finished the checks.");
    return end(threadId, turnId, "completed");
  }
  if (script === "readboth") {
    const command = "cat a.txt b.txt";
    whole(threadId, turnId, {
      type: "commandExecution",
      id: "cmd_both",
      command,
      cwd: ".",
      status: "completed",
      commandActions: [
        { type: "read", command: "cat a.txt", name: "a.txt", path: "a.txt" },
        { type: "read", command: "cat b.txt", name: "b.txt", path: "b.txt" },
      ],
      aggregatedOutput: "a\nb\n",
      exitCode: 0,
      durationMs: 3,
    });
    await say(threadId, turnId, "Read both.");
    return end(threadId, turnId, "completed");
  }
  if (script === "approve" || script === "read-approve" || script === "ps-approve" || script === "ps-read-approve" || script === "ps-far-read-approve") {
    /** A word as Rust's shlex writes it: bare, in '…', or in "…" when it holds a backslash. @param {string} w */
    const worded = (w) => (/^[A-Za-z0-9_+\-./:@]+$/.test(w) ? w : /[\\']/.test(w) ? `"${w.replace(/(["\\$`])/g, "\\$1")}"` : `'${w}'`);
    const psScript = script === "ps-approve" ? "Remove-Item -Recurse build" : script === "ps-far-read-approve" ? "Get-Content ../far/a.txt | Select-Object -First 2" : "Get-Content a.txt | Select-Object -First 2";
    const ps = [env.FAKE_CODEX_POWERSHELL || "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-Command", psScript].map(worded).join(" ");
    const item =
      script === "approve"
        ? { type: "commandExecution", id: "cmd_rm", command: "rm -rf build", cwd: ".", commandActions: [{ type: "unknown", command: "rm -rf build" }] }
        : script === "read-approve"
          ? { type: "commandExecution", id: "cmd_cat", command: "cat a.txt", cwd: ".", commandActions: [{ type: "read", command: "cat a.txt", name: "a.txt", path: "a.txt" }] }
          : { type: "commandExecution", id: "cmd_ps", command: ps, cwd: ".", commandActions: [{ type: "unknown", command: ps }] };
    // Its hooks are handed the command as its model wrote it, before Codex wraps it in its shell (the trait
    // `hooks.preToolCommand`): the hook before it runs ahead of the approval, and one that refuses it is asked nothing.
    const bare = script === "approve" ? "rm -rf build" : script === "read-approve" ? "cat a.txt" : psScript;
    /** @type {any} */
    let decision;
    const hooked = await called(threadId, turnId, { id: item.id, tool: "Bash", input: { command: bare } }, async () => {
      notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
      const rule = script === "approve" ? ["rm", "-rf", "build"] : null;
      const answer = await ask("item/commandExecution/requestApproval", { threadId, turnId, itemId: item.id, command: item.command, cwd: ".", commandActions: item.commandActions, proposedExecpolicyAmendment: rule, startedAtMs: Date.now() });
      decision = answer?.result?.decision;
      const ok = decision === "accept" || decision === "acceptForSession" || !!decision?.acceptWithExecpolicyAmendment;
      notify("item/completed", { threadId, turnId, item: { ...item, status: ok ? "completed" : "declined", aggregatedOutput: ok ? "done\n" : "", exitCode: ok ? 0 : null } });
      return ok ? "done\n" : FAILED;
    });
    await say(threadId, turnId, hooked.refused !== undefined ? `refused:${hooked.refused}` : `decision: ${typeof decision === "string" ? decision : JSON.stringify(decision)}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "net-approve") {
    const item = { type: "commandExecution", id: "cmd_npm", command: "npm install", cwd: ".", commandActions: [{ type: "unknown", command: "npm install" }] };
    notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
    const answer = await ask("item/commandExecution/requestApproval", { threadId, turnId, itemId: item.id, command: item.command, cwd: ".", commandActions: item.commandActions, networkApprovalContext: { host: "registry.npmjs.org", protocol: "https" }, startedAtMs: Date.now() });
    const decision = answer?.result?.decision;
    notify("item/completed", { threadId, turnId, item: { ...item, status: decision === "accept" ? "completed" : "declined", aggregatedOutput: "", exitCode: decision === "accept" ? 0 : null } });
    await say(threadId, turnId, `decision: ${typeof decision === "string" ? decision : JSON.stringify(decision)}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "patch-approve") {
    const changes = [{ path: "a.txt", kind: { type: "add" }, diff: "one\ntwo\n" }];
    notify("item/started", { threadId, turnId, item: { type: "fileChange", id: "patch_ask", changes, status: "inProgress" } });
    const answer = await ask("item/fileChange/requestApproval", { threadId, turnId, itemId: "patch_ask", startedAtMs: Date.now() });
    const ok = answer?.result?.decision === "accept" || answer?.result?.decision === "acceptForSession";
    notify("item/completed", { threadId, turnId, item: { type: "fileChange", id: "patch_ask", changes, status: ok ? "completed" : "declined" } });
    await say(threadId, turnId, `decision: ${answer?.result?.decision}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "more-access") {
    const answer = await ask("item/permissions/requestApproval", { threadId, turnId, itemId: "perm_1", cwd: ".", reason: "fetch a page", permissions: { network: { enabled: true }, fileSystem: null }, startedAtMs: Date.now() });
    await say(threadId, turnId, `granted: ${JSON.stringify(answer?.result?.permissions)}${answer?.result?.scope === "session" ? " for the session" : ""}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "subagent" || script === "subagent-slow") {
    const child = randomUUID();
    // Its sub-agent's thread opens with the thread's config, Filament's server and the trust of its hooks among it: its
    // command's hooks are called with the sub-agent's thread as their session.
    threads.set(child, { id: child, cwd: ".", name: null, parent: threadId, mcpUrl: threads.get(threadId)?.mcpUrl ?? null, hooks: threads.get(threadId)?.hooks });
    const spawn = { type: "collabAgentToolCall", id: "spawn_1", tool: "spawnAgent", senderThreadId: threadId, receiverThreadIds: [], prompt: "count the files", model: "gpt-5.6-terra", reasoningEffort: "low", agentsStates: {} };
    notify("item/started", { threadId, turnId, item: { ...spawn, status: "inProgress" } });
    if (script === "subagent-slow") await new Promise((r) => setTimeout(r, Number(env.FAKE_CODEX_SPAWN_MS) || 800));
    notify("thread/started", { thread: { id: child, parentThreadId: threadId, cwd: "." } });
    notify("item/completed", { threadId, turnId, item: { ...spawn, status: "completed", receiverThreadIds: [child] } });
    const childTurn = `turn_${randomUUID().slice(0, 8)}`;
    notify("turn/started", { threadId: child, turn: { id: childTurn, status: "inProgress", items: [] } });
    notify("item/started", { threadId: child, turnId: childTurn, item: { type: "reasoning", id: "c_rsn", summary: [], content: [] } });
    notify("item/reasoning/summaryTextDelta", { threadId: child, turnId: childTurn, itemId: "c_rsn", delta: "Counting", summaryIndex: 0 });
    notify("item/completed", { threadId: child, turnId: childTurn, item: { type: "reasoning", id: "c_rsn", summary: ["Counting"], content: [] } });
    const ls = { type: "commandExecution", id: "c_ls", command: "ls", cwd: ".", status: "completed", commandActions: [{ type: "listFiles", command: "ls", path: "." }], aggregatedOutput: "a\nb\n", exitCode: 0 };
    const listed = await called(child, childTurn, { id: ls.id, tool: "Bash", input: { command: "ls" } }, async () => (whole(child, childTurn, ls), "a\nb\n"));
    await say(child, childTurn, listed.refused !== undefined ? `refused:${listed.refused}` : "There are 2 files.");
    usage(child, childTurn, 300, 0, 20);
    notify("turn/completed", { threadId: child, turn: { id: childTurn, status: "completed", error: null, items: [] } });
    whole(threadId, turnId, { type: "collabAgentToolCall", id: "wait_1", tool: "wait", status: "completed", senderThreadId: threadId, receiverThreadIds: [child], prompt: null, model: null, reasoningEffort: null, agentsStates: { [child]: { status: "completed", message: "There are 2 files." } } });
    usage(threadId, turnId, 800, 0, 25);
    await say(threadId, turnId, "The sub-agent counted 2 files.");
    return end(threadId, turnId, "completed");
  }
  if (script === "subagent-approve") {
    const child = randomUUID();
    threads.set(child, { id: child, cwd: ".", name: null, parent: threadId });
    const spawn = { type: "collabAgentToolCall", id: "spawn_2", tool: "spawnAgent", senderThreadId: threadId, receiverThreadIds: [], prompt: "clean the build", model: "gpt-5.6-terra", reasoningEffort: "low", agentsStates: {} };
    notify("item/started", { threadId, turnId, item: { ...spawn, status: "inProgress" } });
    notify("thread/started", { thread: { id: child, parentThreadId: threadId, cwd: "." } });
    notify("item/completed", { threadId, turnId, item: { ...spawn, status: "completed", receiverThreadIds: [child] } });
    const childTurn = `turn_${randomUUID().slice(0, 8)}`;
    notify("turn/started", { threadId: child, turn: { id: childTurn, status: "inProgress", items: [] } });
    const item = { type: "commandExecution", id: "c_rm", command: "rm -rf build", cwd: ".", commandActions: [{ type: "unknown", command: "rm -rf build" }] };
    notify("item/started", { threadId: child, turnId: childTurn, item: { ...item, status: "inProgress" } });
    const answer = await ask("item/commandExecution/requestApproval", { threadId: child, turnId: childTurn, itemId: item.id, command: item.command, cwd: ".", commandActions: item.commandActions, proposedExecpolicyAmendment: null, startedAtMs: Date.now() });
    const decision = answer?.result?.decision;
    notify("item/completed", { threadId: child, turnId: childTurn, item: { ...item, status: decision === "accept" ? "completed" : "declined", aggregatedOutput: "", exitCode: decision === "accept" ? 0 : null } });
    notify("turn/completed", { threadId: child, turn: { id: childTurn, status: "completed", error: null, items: [] } });
    await say(threadId, turnId, `the sub-agent's decision: ${JSON.stringify(decision)}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "fail" || script === "fail-unsaid" || script === "fail-spent" || script === "fail-calls" || script === "fail-tool" || script === "fail-open" || script === "fail-edit" || script === "fail-read" || script === "fail-effect" || script === "fail-ps" || script === "fail-bash" || script === "fail-compact") {
    if (script === "fail-compact") {
      whole(threadId, turnId, { type: "contextCompaction", id: `cmp_f_${randomUUID().slice(0, 8)}` });
      notify("thread/compacted", { threadId, turnId });
    }
    if (["fail-read", "fail-effect", "fail-ps", "fail-bash"].includes(script)) {
      const cmd = script === "fail-ps" ? "powershell.exe -Command 'Get-Content notes.txt'" :
        script === "fail-bash" ? "/bin/bash -lc 'cat notes.txt'" :
        script === "fail-read" ? "cat notes.txt" : "powershell.exe -Command 'npm run deploy'";
      await command(threadId, turnId, { type: "commandExecution", id: "read_before_limit", command: cmd, cwd: ".", status: "completed", commandActions: [{ type: "read", path: "notes.txt", command: cmd }], aggregatedOutput: "note amber", exitCode: 0, durationMs: 2 });
    }
    if (script === "fail-open") {
      notify("item/started", { threadId, turnId, item: { type: "commandExecution", id: "cmd_pending", command: "npm test", cwd: ".", status: "inProgress" } });
    }
    if (script === "fail-edit" && env.FAKE_CODEX_WRITE_ONCE) {
      const changes = [{ path: env.FAKE_CODEX_WRITE_ONCE, kind: { type: "add" }, diff: "@@ -0,0 +1 @@\n+amber\n" }];
      notify("item/started", { threadId, turnId, item: { type: "fileChange", id: "patch_once", changes, status: "inProgress" } });
      writeFileSync(env.FAKE_CODEX_WRITE_ONCE, "amber\n", { flag: "wx" });
      notify("item/completed", { threadId, turnId, item: { type: "fileChange", id: "patch_once", changes, status: "completed" } });
    }
    if (script === "fail-tool") {
      const cmd = "git status --short";
      await command(threadId, turnId, { type: "commandExecution", id: "cmd_before_limit", command: cmd, cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: cmd }], aggregatedOutput: "", exitCode: 0, durationMs: 2 });
    }
    if (script === "fail-spent") {
      await say(threadId, turnId, "Starting on it.");
      usage(threadId, turnId, 1400, 1000, 50);
    }
    if (script === "fail-calls") {
      await say(threadId, turnId, "Two calls in.");
      usage(threadId, turnId, 1000, 800, 20);
      usage(threadId, turnId, 1500, 1200, 30);
    }
    const error = { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null };
    notify("error", { threadId, turnId, error, willRetry: false });
    return end(threadId, turnId, "failed", script === "fail-unsaid" ? null : error);
  }
  if (script === "steer") {
    const turn = running.get(threadId);
    if (turn) {
      turn.onInterrupt = () => end(threadId, turnId, "interrupted");
      // The answer comes a moment after the words were taken, as the model's next call's would; one at a time. Pictures
      // that came with them are said back by their count (`[1 picture]`).
      let answering = Promise.resolve();
      turn.onSteer = (words, pictures = 0) => {
        answering = answering
          .then(() => new Promise((r) => setTimeout(r, 20)))
          .then(() => say(threadId, turnId, `heard:${words}${pictures ? ` [${pictures} picture${pictures === 1 ? "" : "s"}]` : ""}`))
          .then(() => (/~again\b/.test(words) ? undefined : end(threadId, turnId, "completed")));
      };
    }
    // `~mcpcall <tool> <json>`: its first step a call of one of Filament's tools (`mcpCall`), before the rest.
    if (/~mcpcall\b/.test(text)) await mcpCall(threadId, turnId, text);
    // `~compactfirst`: Codex compacts its context before its words, as it does before a model call; with `~aftercall`,
    // after a command of its own (`cmd_s1`).
    if (/~compactfirst\b/.test(text)) {
      if (/~aftercall\b/.test(text)) await echoed(threadId, turnId, "cmd_s1", "before");
      whole(threadId, turnId, { type: "contextCompaction", id: `cmp_s_${randomUUID().slice(0, 8)}` });
      notify("thread/compacted", { threadId, turnId });
    }
    await say(threadId, turnId, "Working on it…");
    // `~twoedits` (`~threeedits`): Codex changes two files (three) of its folder before its next step, each change
    // completed (core/drift.js STALE_FILES: three is a checklist left stale).
    const edits = /~threeedits\b/.test(text) ? ["a", "b", "c"] : /~twoedits\b/.test(text) ? ["a", "b"] : [];
    if (edits.length)
      for (const [id, path] of edits.map((f) => [`patch_${f}`, `${f}.txt`])) {
        const changes = [{ path, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }];
        notify("item/started", { threadId, turnId, item: { type: "fileChange", id, changes, status: "inProgress" } });
        notify("item/completed", { threadId, turnId, item: { type: "fileChange", id, changes, status: "completed" } });
      }
    /** Whether the turn still runs: a command's hook may have ended it with what it said. */
    const on = () => running.get(threadId)?.id === turnId;
    // `~readfile <path>`: Codex reads a file with its shell (`cat`, a `read` action naming it); `~editfile <path>`: it
    // edits one with its apply_patch, which its hooks see as `apply_patch` with the patch as its command (Codex 0.163, the
    // parity probe's hooks.editCalls), the change completed.
    for (const [, path] of text.matchAll(/~readfile (\S+)/g))
      if (on()) await command(threadId, turnId, { type: "commandExecution", id: `rf_${path.replace(/\W/g, "_")}`, command: `cat ${path}`, cwd: ".", status: "completed", commandActions: [{ type: "read", command: `cat ${path}`, name: basename(path), path }], aggregatedOutput: "", exitCode: 0, durationMs: 2 });
    /**
     * A patch Codex applies, its file change's item between its hooks: its apply_patch's, or its shell's command's;
     * `fails`, one it could not apply, whose item fails.
     * @param {string} id @param {any[]} changes @param {string} patch @param {string} [tool] @param {boolean} [fails]
     */
    const patched = async (id, changes, patch, tool = "apply_patch", fails = false) => {
      // One its shell ran has no hook after it, as Codex runs none there; nor has one that failed. One its hook rewrote
      // changes the files the rewrite names, as its headers name them.
      const h = await called(threadId, turnId, { id, tool, input: { command: patch } }, async (given) => {
        const now = typeof given?.command === "string" && given.command !== patch ? changesOf(given.command) : changes;
        notify("item/started", { threadId, turnId, item: { type: "fileChange", id, changes: now, status: "inProgress" } });
        notify("item/completed", { threadId, turnId, item: { type: "fileChange", id, changes: now, status: fails ? "failed" : "completed" } });
        return fails ? FAILED : "";
      }, { noPost: tool !== "apply_patch" });
      if (h.context) running.get(threadId)?.onSteer?.(h.context);
    };
    for (const [, path] of text.matchAll(/~editfile (\S+)/g))
      if (on()) await patched(`ef_${path.replace(/\W/g, "_")}`, [{ path, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }], `*** Begin Patch\n*** Update File: ${path}\n@@\n-a\n+b\n*** End Patch\n`);
    // `~shellpatch <new>[,<new>…]`: a patch its model runs through its shell, which Codex applies itself, its hooks
    // seeing the command alone (codex-rs apply-patch invocation.rs): the files the patch adds.
    for (const [, list] of text.matchAll(/~shellpatch (\S+)/g))
      if (on()) {
        const added = list.split(",");
        const id = `sp_${added[0].replace(/\W/g, "_")}`;
        const cmd = `apply_patch <<'EOF'\n*** Begin Patch\n${added.map((a) => `*** Add File: ${a}\n+new\n`).join("")}*** End Patch\nEOF`;
        await patched(id, added.map((path) => ({ path, kind: { type: "add" }, diff: "new\n" })), cmd, "Bash");
      }
    // `~patchfails <path> <new>`: an apply_patch of Codex's that edits the file and adds the new one, which fails.
    for (const [, path, added] of text.matchAll(/~patchfails (\S+) (\S+)/g))
      if (on())
        await patched(
          `pf_${path.replace(/\W/g, "_")}`,
          [{ path, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }, { path: added, kind: { type: "add" }, diff: "new\n" }],
          `*** Begin Patch\n*** Update File: ${path}\n@@\n-a\n+b\n*** Add File: ${added}\n+new\n*** End Patch\n`,
          "apply_patch",
          true,
        );
    // `~patchtwo <path> <new>`: one patch that edits a file and adds another, a card each.
    for (const [, path, added] of text.matchAll(/~patchtwo (\S+) (\S+)/g))
      if (on())
        await patched(
          `pt_${path.replace(/\W/g, "_")}`,
          [{ path, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }, { path: added, kind: { type: "add" }, diff: "new\n" }],
          `*** Begin Patch\n*** Update File: ${path}\n@@\n-a\n+b\n*** Add File: ${added}\n+new\n*** End Patch\n`,
        );
    // `~threefails`: `npm test` fails three times in a row, exit code 1; with `~editbetween`, Codex patches a.txt between
    // the first run and the second and b.txt between the second and the third (apply_patch), each change completed.
    if (/~threefails\b/.test(text))
      for (let i = 1; i <= 3 && on(); i++) {
        if (i > 1 && /~editbetween\b/.test(text)) {
          const id = `between_${i}`;
          const changes = [{ path: i === 2 ? "a.txt" : "b.txt", kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }];
          notify("item/started", { threadId, turnId, item: { type: "fileChange", id, changes, status: "inProgress" } });
          notify("item/completed", { threadId, turnId, item: { type: "fileChange", id, changes, status: "completed" } });
        }
        await command(threadId, turnId, { type: "commandExecution", id: `fails_${i}`, command: "npm test", cwd: ".", status: "failed", commandActions: [{ type: "unknown", command: "npm test" }], aggregatedOutput: "1 failing\n", exitCode: 1, durationMs: 5 });
      }
    // `~quietruns <n>`: `ls` runs n times in a row, each a step of its own, with no words between (core/quiet.js) — but,
    // with `~quietsay <k>`, words to the person after the k-th.
    const quietSays = Number(/~quietsay (\d+)/.exec(text)?.[1] || 0);
    for (let i = 1; i <= Number(/~quietruns (\d+)/.exec(text)?.[1] || 0) && on(); i++) {
      await command(threadId, turnId, { type: "commandExecution", id: `quiet_${i}`, command: "ls", cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: "ls" }], aggregatedOutput: "a.txt\n", exitCode: 0, durationMs: 2 });
      if (i === quietSays) await say(threadId, turnId, "Found it in a.txt; fixing it now.");
    }
    // `~threefolders`: `npm test` fails once in each of three folders (`cwd`), exit code 1; `~onerun`: it runs once
    // in the turn's folder, and passes.
    if (/~threefolders\b/.test(text))
      for (const dir of ["packages/a", "packages/b", "packages/c"])
        if (on()) await command(threadId, turnId, { type: "commandExecution", id: `folder_${dir.slice(-1)}`, command: "npm test", cwd: dir, status: "failed", commandActions: [{ type: "unknown", command: "npm test" }], aggregatedOutput: "1 failing\n", exitCode: 1, durationMs: 5 });
    if (/~onerun\b/.test(text) && on()) await command(threadId, turnId, { type: "commandExecution", id: "one_run", command: "npm test", cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: "npm test" }], aggregatedOutput: "3 passing\n", exitCode: 0, durationMs: 5 });
    if (on()) ticks(threadId, turnId);
    return;
  }
  if (script === "review") {
    const turn = running.get(threadId);
    if (turn) {
      turn.review = true;
      turn.onInterrupt = () => end(threadId, turnId, "interrupted");
    }
    await say(threadId, turnId, "Reviewing…");
    ticks(threadId, turnId);
    return;
  }
  if (script === "slow") {
    // Interruptible from its first word on: a stop may come as soon as one is heard.
    const turn = running.get(threadId);
    if (turn) turn.onInterrupt = () => end(threadId, turnId, "interrupted");
    await say(threadId, turnId, "Working on it…");
    return;
  }
  if (script === "ask" || script === "ask-nothing") {
    const files = [{ id: "q1", header: "Pick", question: "Which file?", isOther: false, isSecret: false, options: [{ label: "a.txt", description: "" }, { label: "b.txt", description: "" }] }];
    const answer = await ask("item/tool/requestUserInput", { threadId, turnId, itemId: "ask_1", isBlocking: true, questions: script === "ask" ? files : [] });
    await say(threadId, turnId, `answers: ${JSON.stringify(answer?.result?.answers)}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "ask-crash") {
    void ask("item/tool/requestUserInput", { threadId, turnId, itemId: "ask_4", isBlocking: true, questions: [{ id: "q1", header: "Pick", question: "Which file?", isOther: true, isSecret: false, options: [] }] });
    await new Promise((r) => setTimeout(r, 150));
    process.exit(3);
  }
  if (script === "ask-withdrawn") {
    const requestId = nextId;
    void ask("item/tool/requestUserInput", { threadId, turnId, itemId: "ask_2", isBlocking: true, questions: [{ id: "q1", header: "Pick", question: "Which file?", isOther: true, isSecret: false, options: [{ label: "a.txt", description: "" }] }] });
    await new Promise((r) => setTimeout(r, 150));
    notify("serverRequest/resolved", { threadId, requestId });
    await say(threadId, turnId, "Went on without it.");
    return end(threadId, turnId, "completed");
  }
  if (script === "elicit" || script === "elicit-odd") {
    const space = { type: "string", title: "Space", enum: ["eng", "ops"] };
    const requestedSchema = script === "elicit" ? { type: "object", properties: { space }, required: ["space"] } : { type: "object", properties: {} };
    const answer = await ask("mcpServer/elicitation/request", { threadId, turnId, serverName: "docs", mode: "form", _meta: null, message: "Which space?", requestedSchema });
    await say(threadId, turnId, `elicit: ${JSON.stringify(answer?.result)}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "mcp-approve") {
    const item = { type: "mcpToolCall", id: "mcp_1", server: "docs", tool: "search_docs", arguments: { query: "tabs" }, result: null, error: null, durationMs: null };
    notify("item/started", { threadId, turnId, item: { ...item, status: "inProgress" } });
    const meta = { codex_approval_kind: "mcp_tool_call", persist: ["session", "always"], tool_description: "Search the docs", tool_params: item.arguments };
    const answer = await ask("mcpServer/elicitation/request", { threadId, turnId, serverName: "docs", mode: "form", _meta: meta, message: 'Allow the docs MCP server to run tool "search_docs"?', requestedSchema: { type: "object", properties: {} } });
    const ok = answer?.result?.action === "accept";
    const done = ok ? { status: "completed", result: { content: [{ type: "text", text: "found" }], structuredContent: null } } : { status: "failed", error: { message: "user rejected MCP tool call" } };
    notify("item/completed", { threadId, turnId, item: { ...item, ...done } });
    await say(threadId, turnId, `mcp: ${JSON.stringify(answer?.result)}`);
    return end(threadId, turnId, "completed");
  }
  if (script === "compact") {
    if (/~afterwords\b/.test(text)) await say(threadId, turnId, "Working on it…");
    const calls = /~aftercall\b/.test(text);
    for (const [k, id] of (/~twice\b/.test(text) ? ["cmp_1", "cmp_2"] : ["cmp_1"]).entries()) {
      if (calls) await echoed(threadId, turnId, `cmd_c${k + 1}`, `before ${k + 1}`);
      await hook(threadId, turnId, "PreCompact", { trigger: "auto" });
      // Each named anew, as Codex names its items.
      whole(threadId, turnId, { type: "contextCompaction", id: `${id}_${randomUUID().slice(0, 8)}` });
      notify("thread/compacted", { threadId, turnId });
    }
    if (calls) await echoed(threadId, turnId, "cmd_after", "after");
    await say(threadId, turnId, "Compacted.");
    return end(threadId, turnId, "completed");
  }
  if (script === "rename") {
    notify("thread/name/updated", { threadId, threadName: "Fake named thread" });
    await say(threadId, turnId, "Named.");
    return end(threadId, turnId, "completed");
  }
  if (script === "limits") {
    // Codex's updates are sparse: this one says the five-hour window's use alone, and the plan; a weekly window
    // without its use (off the protocol) says nothing of it.
    const secondary = { usedPercent: null, windowDurationMins: 10080, resetsAt: null };
    notify("account/rateLimits/updated", { rateLimits: { limitId: "codex", primary: { usedPercent: 55, windowDurationMins: null, resetsAt: null }, secondary, credits: null, planType: "pro" } });
    // A model's own allowance comes the same way: what it says is never the plan's.
    notify("account/rateLimits/updated", { rateLimits: { limitId: "gpt-6-astra", primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: null }, credits: { hasCredits: false, unlimited: false, balance: "0" }, planType: "free", rateLimitReachedType: "rate_limit_reached" } });
    await say(threadId, turnId, "Counted.");
    return end(threadId, turnId, "completed");
  }
  if (script === "account-change") {
    // Another account signs in, in a terminal: Codex says so, and the words wait until Filament has read its windows.
    account = { type: "chatgpt", email: "ops@example.com", planType: "pro" };
    const read = new Promise((r) => (reread = () => r(null)));
    notify("account/updated", { authMode: "chatgpt", planType: "pro" });
    await read;
    reread = null;
    await say(threadId, turnId, "Signed in as another.");
    return end(threadId, turnId, "completed");
  }
  if (script === "stray-child") {
    notify("thread/started", { thread: { id: randomUUID(), parentThreadId: threadId, cwd: "." } });
    await say(threadId, turnId, "Done.");
    return end(threadId, turnId, "completed");
  }
  if (script === "lastwords") {
    await say(threadId, turnId, "Working…");
    while (env.FAKE_CODEX_EXIT_GATE && !existsSync(env.FAKE_CODEX_EXIT_GATE)) await new Promise((r) => setTimeout(r, 10));
    await say(threadId, turnId, "last words");
    await end(threadId, turnId, "completed");
    return void process.stdout.write("", () => process.exit(3));
  }
  if (script === "crash") {
    await say(threadId, turnId, "Starting…");
    process.exit(3);
  }
  if (script === "shell") {
    const cmd = /~shell (.+)$/m.exec(text)?.[1]?.trim() || "true";
    const h = await command(threadId, turnId, { type: "commandExecution", id: `sh_${randomUUID().slice(0, 6)}`, command: cmd, cwd: ".", status: "completed", commandActions: [{ type: "unknown", command: cmd }], aggregatedOutput: "", exitCode: 0, durationMs: 2 });
    await say(threadId, turnId, h.refused !== undefined ? `refused:${h.refused}` : "ran");
    return end(threadId, turnId, "completed");
  }
  if (script === "hooked") {
    // A command with its hooks around it, what they said of it said back: `refused:<reason>`, else `ran` with the
    // result that stood in its place (`result:`) and the words after it (`context:`); then, where the test ticks
    // (FAKE_CODEX_TICK_DIR), a command at each tick until the file `done` is there. `~stoprefuses`: words steered while
    // its Stop hook runs are refused, as by a Codex whose turn ended first.
    const now = running.get(threadId);
    if (now && /~stoprefuses\b/.test(text)) now.refusesAtStop = true;
    // `~cached`: its first model call read the thread from the provider's cache.
    if (/~cached\b/.test(text)) usage(threadId, turnId, 1200, 9000, 40);
    const command = (/~hooked (.+)$/m.exec(text)?.[1] || "").replace(/~stoprefuses\b|~cached\b|~lagged\b|~noend\b|~strangerhooks\b/g, "").trim() || "echo hooked";
    const item = { type: "commandExecution", id: `hooked_${randomUUID().slice(0, 6)}`, command, cwd: ".", status: "completed", commandActions: [{ type: "unknown", command }], aggregatedOutput: "hooked\n", exitCode: 0, durationMs: 2 };
    const h = await called(threadId, turnId, { id: item.id, tool: "Bash", input: { command } }, async () => (whole(threadId, turnId, item), "hooked\n"));
    await say(threadId, turnId, h.refused !== undefined ? `refused:${h.refused}` : ["ran", h.result !== undefined ? `result:${h.result}` : "", h.context ? `context:${h.context}` : ""].filter(Boolean).join("\n"));
    const dir = env.FAKE_CODEX_TICK_DIR;
    if (dir) {
      ticks(threadId, turnId);
      while (!existsSync(join(dir, "done"))) await tick();
    }
    if (/~latereroute\b/.test(text)) notify("model/rerouted", { threadId, turnId, fromModel: "gpt-6-astra", toModel: "gpt-6-nano", reason: "capacity" });
    return end(threadId, turnId, "completed");
  }
  if (script === "waitfor") {
    const file = /~waitfor (\S+)/.exec(text)?.[1] || "";
    await say(threadId, turnId, "Waiting…");
    while (!existsSync(file)) await tick();
    await say(threadId, turnId, "Waited.");
    return end(threadId, turnId, "completed");
  }
  const holds = /~holds (\d+)/.exec(text);
  usage(threadId, turnId, holds ? Number(holds[1]) : 900, 0, 12);
  await say(threadId, turnId, env.FAKE_CODEX_REPLY ?? `Echo: ${text}`);
  end(threadId, turnId, "completed");
}

/** @param {any} msg */
async function handle(msg) {
  if (env.FAKE_CODEX_CALLS) appendFileSync(env.FAKE_CODEX_CALLS, JSON.stringify({ method: msg.method || null, id: msg.id ?? null, params: msg.params ?? null, result: msg.result ?? null, jsonrpc: msg.jsonrpc ?? null }) + "\n");
  if (msg.id != null && !msg.method) {
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    return;
  }
  if (msg.id == null) return; // initialized
  const p = msg.params || {};
  const reply = (/** @type {any} */ result) => send({ id: msg.id, result });
  const refuse = (/** @type {number} */ code, /** @type {string} */ message) => send({ id: msg.id, error: { code, message } });
  switch (msg.method) {
    case "initialize":
      while (env.FAKE_CODEX_INIT_GATE && !existsSync(env.FAKE_CODEX_INIT_GATE)) await new Promise((r) => setTimeout(r, 20));
      return reply({ userAgent: `filament/${env.FAKE_CODEX_VERSION || "0.154.0"} (fake; test)`, codexHome: ".", platformFamily: "test", platformOs: "test" });
    case "account/read":
      return reply(signedOut() ? { account: null, requiresOpenaiAuth: env.FAKE_CODEX_SIGNED_OUT !== "provider" } : { account, requiresOpenaiAuth: true });
    case "account/rateLimits/read": {
      if (signedOut()) return refuse(-32600, "codex account authentication required to read rate limits");
      if (env.FAKE_CODEX_LIMITS_FAIL === "1") return refuse(-32603, "failed to fetch codex rate limits");
      // The second account's plan has no weekly window.
      const weekly = account.email === "dev@example.com" ? { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1791900000 } : null;
      if (env.FAKE_CODEX_SPENT === "1" || env.FAKE_CODEX_SPENT === "0") {
        const now = Math.round(Date.now() / 1000);
        const left = Array.from({ length: resetCredits }, (_, i) => ({ id: `rc_${i}`, grantedAt: now - 86400, expiresAt: now + (10 + i * 10) * 86400, resetType: "codexRateLimits", status: "available", title: null }));
        reply({
          rateLimits: { limitId: "codex", primary: { usedPercent: spent ? 100 : 0, windowDurationMins: 300, resetsAt: now + 3600 }, secondary: { usedPercent: 64, windowDurationMins: 10080, resetsAt: now + 3 * 86400 }, credits: { hasCredits: false, unlimited: false, balance: "0" }, planType: "plus", rateLimitReachedType: spent ? "rate_limit_reached" : null },
          rateLimitResetCredits: { availableCount: resetCredits, credits: left },
        });
        return reread?.();
      }
      reply({ rateLimits: { limitId: "codex", primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1791400000 }, secondary: weekly, credits: null, planType: null } });
      return reread?.();
    }
    case "account/login/start": {
      if (p.type === "apiKey") {
        if (!String(p.apiKey || "").startsWith("sk-")) return refuse(-32602, `invalid OpenAI API key ${p.apiKey}`);
        writeFileSync(homeAuth, JSON.stringify({ OPENAI_API_KEY: p.apiKey }));
        account = { type: "apiKey" };
        reply({ type: "apiKey" });
        notify("account/login/completed", { loginId: null, success: true, error: null });
        return notify("account/updated", { authMode: "apikey", planType: null });
      }
      if (p.type !== "chatgpt" && p.type !== "chatgptDeviceCode") return refuse(-32602, `unsupported login type ${p.type}`);
      if (login) clearTimeout(login.timer);
      const id = `login-${randomUUID().slice(0, 8)}`;
      const ends = env.FAKE_CODEX_LOGIN || "ok";
      login = {
        id,
        timer:
          ends === "wait"
            ? null
            : setTimeout(() => {
                login = null;
                if (ends === "ok") writeFileSync(homeAuth, JSON.stringify({ email: "dev@example.com" }));
                notify("account/login/completed", { loginId: id, success: ends === "ok", error: ends === "ok" ? null : "the sign-in was refused" });
                if (ends === "ok") notify("account/updated", { authMode: "chatgpt", planType: "plus" });
              }, Number(env.FAKE_CODEX_LOGIN_MS || 150)),
      };
      return reply(
        p.type === "chatgpt"
          ? { type: "chatgpt", loginId: id, authUrl: `https://auth.example.test/oauth/authorize?state=${id}` }
          : { type: "chatgptDeviceCode", loginId: id, verificationUrl: "https://auth.example.test/codex/device", userCode: "FAKE-1234" },
      );
    }
    case "account/login/cancel": {
      if (!login || login.id !== p.loginId) return reply({ status: "notFound" });
      clearTimeout(login.timer);
      login = null;
      reply({ status: "canceled" });
      return notify("account/login/completed", { loginId: p.loginId, success: false, error: "Login was not completed" });
    }
    case "account/logout":
      rmSync(homeAuth, { force: true });
      reply({});
      return notify("account/updated", { authMode: null, planType: null });
    case "account/rateLimitResetCredit/consume": {
      // One credit per key: the same key again is the same attempt.
      if (redeemed.has(p.idempotencyKey)) return reply({ outcome: "alreadyRedeemed" });
      if (!resetCredits) return reply({ outcome: "noCredit" });
      if (!spent) return reply({ outcome: "nothingToReset" });
      redeemed.add(p.idempotencyKey);
      resetCredits -= 1;
      spent = false;
      if (env.FAKE_CODEX_CONSUME_LOST === "1" && redeemed.size === 1) return refuse(-32603, "the answer was lost");
      return reply({ outcome: "reset" });
    }
    case "model/list": {
      if (env.FAKE_CODEX_TIERS === "offline") return refuse(-32603, "list offline");
      // Two pages: the first model, then the rest.
      const models = env.FAKE_CODEX_TIERS === "switch" && account?.planType === "pro" ? MODELS.map((m) => ({ ...m, serviceTiers: [] })) : MODELS;
      const all = p.includeHidden ? models : models.filter((m) => !m.hidden);
      return reply(p.cursor === "2" ? { data: all.slice(1), nextCursor: null } : { data: all.slice(0, 1), nextCursor: "2" });
    }
    case "windowsSandbox/readiness":
      return reply({ status: "notConfigured" });
    case "hooks/list": {
      if (env.FAKE_CODEX_HOOKS === "0") return refuse(-32601, `method not found: ${msg.method}`);
      const hooks = [...flagHooks].map(([event, h], i) => ({
        key: hookKey(event),
        eventName: event[0].toLowerCase() + event.slice(1),
        handlerType: "mcpTool",
        server: h.server,
        tool: h.tool,
        matcher: h.matcher,
        source: "sessionFlags",
        sourcePath: "C:\\<session-flags>\\config.toml",
        currentHash: hookHash(event),
        trustStatus: "untrusted",
        enabled: true,
        isManaged: false,
        displayOrder: i,
        timeoutSec: h.timeout,
      }));
      return reply({ data: (Array.isArray(p.cwds) && p.cwds.length ? p.cwds : ["."]).map((/** @type {string} */ cwd) => ({ cwd, hooks, errors: [], warnings: [] })) });
    }
    case "thread/start": {
      if (env.FAKE_CODEX_START_GATE) while (!existsSync(env.FAKE_CODEX_START_GATE)) await tick();
      if (env.FAKE_CODEX_SLOW_START_MS) await new Promise((r) => setTimeout(r, Number(env.FAKE_CODEX_SLOW_START_MS)));
      const id = randomUUID();
      threads.set(id, { id, cwd: p.cwd, name: null, parent: null, ephemeral: p.ephemeral === true, mcpUrl: p.config?.["mcp_servers.filament"]?.url || null, hooks: trustedIn(p.config), servers: Object.fromEntries(Object.entries(p.config || {}).filter(([k]) => /^mcp_servers\.[^.]+$/.test(k)).map(([k, v]) => [k.slice(12), v])) });
      // The thread's own config beside its servers: what of Codex's own it holds back (bridge.js CODEX_HOLDS).
      const config = Object.fromEntries(Object.entries(p.config || {}).filter(([k, v]) => !k.startsWith("mcp_servers.") && typeof v !== "object"));
      // And Filament's server's entry, less its address, which carries the thread's token: how Codex is to offer its
      // tools (bridge.js CODEX_UPFRONT).
      const { url: _url, ...ownServer } = p.config?.["mcp_servers.filament"] || {};
      seen("open", id, { cwd: p.cwd ?? null, system: p.developerInstructions ?? null, servers: Object.keys(p.config || {}).filter((k) => /^mcp_servers\.[^.]+$/.test(k)).map((k) => k.slice(12)), tools: await listedAt(threads.get(id)?.mcpUrl ?? null), mcpInstructions: await instructionsAt(threads.get(id)?.mcpUrl ?? null), hooks: [...trustedIn(p.config)], config, ownServer: p.config?.["mcp_servers.filament"] ? ownServer : null });
      if (env.FAKE_CODEX_SERVED && env.FAKE_CODEX_SEEN) seen("served", id, { servers: await servedOf(p.config) });
      if (env.FAKE_CODEX_TIERS === "change-on-open") notify("account/updated", { authMode: "chatgpt", planType: "pro" });
      reply({ ...threadSpeed(p), thread: { id, cwd: p.cwd, ...(env.FAKE_CODEX_NO_TEMP_ACK ? {} : { ephemeral: p.ephemeral === true }) }, model: env.FAKE_CODEX_THREAD_MODEL || p.model || "gpt-6-astra", sandbox: sandboxOf(p.sandbox), approvalPolicy: p.approvalPolicy, cwd: p.cwd });
      return notify("thread/started", { thread: { id, cwd: p.cwd, parentThreadId: null } });
    }
    case "thread/resume": {
      const prior = threads.get(p.threadId) || saved(p.threadId);
      if (prior?.archived) return refuse(-32600, "session is archived");
      if (env.FAKE_CODEX_RESUME_FAIL === "1" || (history && !prior)) return refuse(-32600, `no rollout found for thread id ${p.threadId}`);
      threads.set(p.threadId, { ...prior, id: p.threadId, cwd: p.cwd || prior?.cwd, name: null, parent: null, heard: prior?.heard || [], mcpUrl: p.config?.["mcp_servers.filament"]?.url || threads.get(p.threadId)?.mcpUrl || null, hooks: trustedIn(p.config), servers: Object.fromEntries(Object.entries(p.config || {}).filter(([k]) => /^mcp_servers\.[^.]+$/.test(k)).map(([k, v]) => [k.slice(12), v])) });
      return reply({ ...threadSpeed(p), thread: { id: p.threadId, cwd: p.cwd }, model: env.FAKE_CODEX_THREAD_MODEL || p.model || "gpt-6-astra", sandbox: sandboxOf(p.sandbox), cwd: p.cwd });
    }
    case "thread/fork": {
      const from = threads.get(p.threadId) || saved(p.threadId);
      if (from?.archived) return refuse(-32600, "session is archived");
      if (!from) return refuse(-32600, `no rollout found for thread id ${p.threadId}`);
      const id = randomUUID();
      const cwd = p.cwd || from.cwd;
      threads.set(id, { id, cwd, name: null, parent: null, heard: [...(from.heard || [])], ephemeral: p.ephemeral === true, mcpUrl: p.config?.["mcp_servers.filament"]?.url || null, hooks: trustedIn(p.config), servers: Object.fromEntries(Object.entries(p.config || {}).filter(([k]) => /^mcp_servers\.[^.]+$/.test(k)).map(([k, v]) => [k.slice(12), v])) });
      persist(threads.get(id));
      if (p.config) seen("fork", id, { from: p.threadId, hooks: [...trustedIn(p.config)] });
      await boundary("fork");
      const confirmed = !env.FAKE_CODEX_NO_TEMP_ACK && !(env.FAKE_CODEX_TICK_DIR && existsSync(join(env.FAKE_CODEX_TICK_DIR, "no-temp")));
      reply({ ...threadSpeed(p), thread: { id, cwd, forkedFromId: p.threadId, ...(confirmed ? { ephemeral: p.ephemeral === true } : {}) }, model: p.model || "gpt-6-astra", sandbox: sandboxOf(p.sandbox), approvalPolicy: p.approvalPolicy, cwd });
      return notify("thread/started", { thread: { id, cwd, parentThreadId: null, forkedFromId: p.threadId } });
    }
    case "thread/inject_items": {
      if (env.FAKE_CODEX_INJECT_FAIL === "1" || (env.FAKE_CODEX_INJECT_FAIL === "running" && running.has(p.threadId))) return refuse(-32602, "invalid items");
      // Filament's context beside a prompt, a developer item that opens with its head, is none of the thread's history.
      const texts = (/** @type {any[]} */ items) => items.flatMap((i) => (Array.isArray(i?.content) ? i.content : []).map((/** @type {any} */ c) => String(c?.text ?? ""))).filter(Boolean).join("\n\n");
      const beside = (p.items || []).filter((/** @type {any} */ i) => i?.role === "developer" && /^Filament(?:,|'s context) /.test(texts([i])));
      // `again`: said again in the turn, after a compaction that came before its model read it.
      const during = (p.items || []).find((/** @type {any} */ i) => i?.role === "developer" && texts([i]).startsWith(steerHead));
      if (during && env.FAKE_CODEX_INJECT_FAIL === "hang-notice") return;
      if (during) {
        const text = texts([during]);
        seen("beside", p.threadId, { text, running: true });
        notices.set(p.threadId, text.slice(steerHead.length));
        return reply({});
      }
      if (beside.length) {
        const text = texts(beside);
        const again = /^Filament's context that went with the message above, said again /.test(text);
        seen("beside", p.threadId, { text, ...(again ? { again: true } : {}) });
        const at = text.indexOf(noticeHead);
        if (!again && at >= 0) notices.set(p.threadId, text.slice(at + noticeHead.length));
      }
      if (beside.length === (p.items || []).length) return reply({});
      if (threads.has(p.threadId)) threads.get(p.threadId).injected = true;
      if (env.FAKE_CODEX_LOG_ACTIONS === "1") {
        const replies = (p.items || []).filter((/** @type {any} */ i) => i?.role === "assistant");
        seen("actions", p.threadId, { text: replies.flatMap((/** @type {any} */ i) => i.content.map((/** @type {any} */ c) => c.text)).join("\n\n") });
      }
      // What the thread is handed as its history, but the model's own past words: a seed's summary and what came back
      // after it, an archive's copy, a catch-up's turns.
      seen("history", p.threadId, { text: texts((p.items || []).filter((/** @type {any} */ i) => i?.role !== "assistant" && !beside.includes(i))) });
      await boundary("history");
      return reply({});
    }
    case "thread/loaded/list":
      return reply({ data: [...threads.keys()], nextCursor: null });
    case "thread/archive":
    case "thread/unarchive": {
      const thread = saved(p.threadId);
      if (!thread) return refuse(-32600, "no saved thread");
      thread.archived = msg.method === "thread/archive";
      persist(thread);
      threads.delete(p.threadId);
      return reply({});
    }
    case "thread/list": {
      const rows = history ? readdirSync(history).filter((n) => n.endsWith(".json")).map((n) => saved(n.slice(0, -5))).filter(Boolean) : [...threads.values()];
      return reply({ data: rows.filter((t) => !t.ephemeral && !!t.archived === !!p.archived).map((t) => ({ id: t.id, cwd: t.cwd, name: t.name, preview: "a fake thread", parentThreadId: t.parent, createdAt: 1791300000, updatedAt: 1791300100 })), nextCursor: null });
    }
    case "thread/unsubscribe":
      await dropped(msg.method, p.threadId);
      if (history) threads.delete(p.threadId);
      return reply({});
    case "thread/compact/start": {
      if (!threads.has(p.threadId)) return refuse(-32600, `thread not found: ${p.threadId}`);
      reply({});
      return compactThread(p.threadId, `turn_${randomUUID().slice(0, 8)}`);
    }
    case "thread/delete": {
      const file = record(p.threadId);
      if (file) rmSync(file, { force: true });
      threads.delete(p.threadId);
      return dropped(msg.method, p.threadId).then(() => reply({}));
    }
    case "turn/start": {
      if (history && !threads.has(p.threadId)) return refuse(-32600, `thread not found: ${p.threadId}`);
      if (!p.input?.length && env.FAKE_CODEX_EMPTY_FAIL === "1") return refuse(-32602, "input must not be empty");
      const turnId = `turn_${randomUUID().slice(0, 8)}`;
      const user = (p.input || []).filter((/** @type {any} */ i) => i.type === "text").map((/** @type {any} */ i) => i.text).join("\n");
      const text = personWords(user || notices.get(p.threadId) || "");
      notices.delete(p.threadId);
      const busy = running.get(p.threadId);
      seen("prompt", p.threadId, { text: user, running: !!busy });
      if (busy) {
        reply({ turn: { id: turnId, status: "inProgress", items: [] } });
        return busy.onSteer?.(text);
      }
      if (env.FAKE_CODEX_TIERS === "limited") return send({ id: msg.id, error: {
        code: -32000, message: "Plan exhausted", data: { errorKind: "usageLimitExceeded" },
      } });
      if (env.FAKE_CODEX_TIERS === "refuse" && p.serviceTierForTurn === "priority") return refuse(-32602, "Fast unavailable on this plan");
      running.set(p.threadId, { id: turnId, onInterrupt: null });
      const thread = threads.get(p.threadId);
      heardBy(p.threadId, text);
      // A turn a `~nextreroute` turn before it marked: Codex moves it off the model it was started on.
      await boundary("start");
      const rerouted = !!thread?.rerouteNext;
      if (thread) thread.rerouteNext = /~nextreroute\b/.test(text);
      if (/~earlyreroute\b/.test(text)) notify("model/rerouted", { threadId: p.threadId, turnId, fromModel: "gpt-6-astra", toModel: "gpt-6-nano", reason: "capacity" });
      reply({ turn: { id: turnId, status: "inProgress", items: [] } });
      if (rerouted) notify("model/rerouted", { threadId: p.threadId, turnId, fromModel: String(p.model || "gpt-6-astra"), toModel: "gpt-6-nano", reason: "capacity" });
      return play(p.threadId, turnId, text);
    }
    case "turn/steer": {
      if (env.FAKE_CODEX_STEER_HANG === "1") return;
      if (!p.input?.length) return refuse(-32602, "input must not be empty");
      const note = notices.get(p.threadId);
      notices.delete(p.threadId);
      // Codex's own precondition: the turn running must be the one named.
      const turn = running.get(p.threadId);
      if (!turn || turn.id !== p.expectedTurnId) return refuse(-32600, turn ? `expected active turn id ${p.expectedTurnId} but found ${turn.id}` : "no active turn to steer");
      if (turn.review) return send({ id: msg.id, error: { code: -32600, message: "cannot steer a review turn", data: { codexErrorInfo: { activeTurnNotSteerable: { turnKind: "review" } } } } });
      if (turn.stopping && turn.refusesAtStop) return refuse(-32600, "no active turn to steer");
      const words = (p.input || []).filter((/** @type {any} */ i) => i.type === "text").map((/** @type {any} */ i) => i.text).join("\n");
      seen("prompt", p.threadId, { text: words, running: true });
      const pictures = (p.input || []).filter((/** @type {any} */ i) => i.type === "image" && /^data:image\/[a-z]+;base64,/.test(String(i.url || ""))).length;
      reply({ turnId: turn.id });
      return turn.onSteer?.(words || note || "", pictures);
    }
    case "turn/interrupt": {
      await boundary("interrupt");
      reply({});
      const turn = running.get(p.threadId);
      if (turn?.id === p.turnId) turn.onInterrupt?.();
      return;
    }
    default:
      return refuse(-32601, `method not found: ${msg.method}`);
  }
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (line) void handle(JSON.parse(line));
  }
});
process.stdin.on("end", () => process.exit(0));

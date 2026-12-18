// Minimal ACP agent for tests. Speaks newline-delimited JSON-RPC on stdio.
// Behaviour: echoes the prompt as text, emits a thought and a fake tool call first, asks permission when the
// prompt contains "perm", records every prompt in a JSONL file given by FAKE_ACP_LOG for assertions.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { personWords } from "./person-words.mjs";
import { clockedAsk, playedClock } from "./agent-clock.mjs";
let buf = "";
const sessions = new Map();
// Claude Code's one model beyond those it lists (ANTHROPIC_CUSTOM_MODEL_OPTION), offered last, as its adapter offers it:
// Claude Code's own list carries it at its bottom, and claude-agent-acp 0.93 keeps it there, past an `availableModels`
// allowlist too (dist/session-model.js `applyAvailableModelsAllowlist`) — read in that source, never run for real.
// Claude Code lays its own settings' `env` over the variables it starts with (claude-agent-acp 0.93 acp-agent.js): under
// FAKE_ACP_SETTINGS, one set in the settings.json of its folder names it, whatever it was started with — read only
// where a test asks it and CLAUDE_CONFIG_DIR names the test's folder, never the person's own.
const settingsEnv = (() => {
  try {
    return process.env.FAKE_ACP_SETTINGS && process.env.CLAUDE_CONFIG_DIR ? JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR, "settings.json"), "utf8"))?.env || {} : {};
  } catch {
    return {};
  }
})();
const customName = settingsEnv.ANTHROPIC_CUSTOM_MODEL_OPTION ?? process.env.ANTHROPIC_CUSTOM_MODEL_OPTION;
const customModel = customName ? [{ value: customName, name: `Custom model (${customName})` }] : [];
// `~leftcmd`'s shell: it starts the command — a process that waits a minute, and outlives it (`detached`: Node ends a
// process's children with it on Windows, which a real shell does not) — writes the command's id to FAKE_ACP_LEFT_PID,
// and waits with it.
const LEFT_SHELL = 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { stdio: "ignore", windowsHide: true, detached: true }); if (process.env.FAKE_ACP_LEFT_PID) require("node:fs").writeFileSync(process.env.FAKE_ACP_LEFT_PID, String(c.pid)); setTimeout(() => {}, 60000);';
/** The words of `~failonce` this process has failed a prompt for. @type {Set<string>} */
const failedOnce = new Set();
/** The forks made and not opened yet: what each holds of the session it was made from. */
const forks = new Map();
/**
 * What each session closed saved of its running totals, as Claude Code writes them into its transcript when its
 * process exits on its own: a session resumed goes on from them. An agent killed saves nothing. Kept in this process —
 * or, under FAKE_ACP_SAVED_DIR, in a file there for each session, which an agent started later reads as Claude Code
 * reads its transcript.
 */
const savedTotals = (() => {
  const here = new Map();
  /** @param {string} id */
  const file = (id) => join(process.env.FAKE_ACP_SAVED_DIR || "", `${id}.json`);
  return {
    /** @param {string} id */
    get: (id) => (!process.env.FAKE_ACP_SAVED_DIR ? here.get(id) : existsSync(file(id)) ? JSON.parse(readFileSync(file(id), "utf8")) : undefined),
    /** @param {string} id @param {any} totals */
    set: (id, totals) => (!process.env.FAKE_ACP_SAVED_DIR ? void here.set(id, totals) : (mkdirSync(process.env.FAKE_ACP_SAVED_DIR, { recursive: true }), writeFileSync(file(id), JSON.stringify(totals)))),
  };
})();
/** The model a session was set to: its model option, `session/set_model`, else the process's `--model`. */
const setTo = (s) => s?.model || (process.argv.includes("--model") ? process.argv[process.argv.indexOf("--model") + 1] : "");
/**
 * The model a session's own messages and counted tokens name. It answers on what it was set to: a family's bare word
 * as that family's model (`opus[1m]` is claude-opus-5), a full name without its marks, and claude-sonnet-5 where it was
 * set to none, to `default` or `auto`, or to a name the fake itself made up (fake-default). FAKE_ACP_ANSWERS_ON: an
 * agent that answers on that model whatever it was set to, and says nothing of it — `@<file>`: on the model that file
 * names as each message is written, on what it was set to while the file is empty or not there.
 */
const answersOn = (s) => {
  const knob = process.env.FAKE_ACP_ANSWERS_ON || "";
  const other = knob.startsWith("@") ? (existsSync(knob.slice(1)) ? readFileSync(knob.slice(1), "utf8").trim() : "") : knob;
  if (other) return other;
  const set = String(setTo(s) || "").replace(/\[[^\]]*\]/g, "").replace(/-(low|medium|high|xhigh|max)$/, "");
  if (!set || set === "default" || set === "auto" || set === "fake-default") return "claude-sonnet-5";
  return /^(opus|sonnet|haiku|fable)$/.test(set) ? `claude-${set}-5` : set;
};
/** What each prompt of a `~steps` turn spends, in ACP's `usage`. */
const STEP_USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };
/** The files a prompt has the agent edit: `~twoedits` a.txt and b.txt, `~threeedits` c.txt too (core/drift.js STALE_FILES). */
const editsAsked = (text) => (/~threeedits\b/i.test(text) ? ["a.txt", "b.txt", "c.txt"] : /~twoedits\b/i.test(text) ? ["a.txt", "b.txt"] : []);
/** How many steps a prompt has the agent take with no words between: `~quietruns <n>`. @param {string} text */
const quietRuns = (text) => Number(/~quietruns (\d+)/i.exec(text)?.[1] || 0);
/** After which of those steps it says words to the person after all: `~quietsay <k>`, else none. @param {string} text */
const quietSays = (text) => Number(/~quietsay (\d+)/i.exec(text)?.[1] || 0);
/** Its words then. */
const QUIET_SAID = "Found it in a.txt; fixing it now.";
/**
 * A session's model calls spent `add` on `model`: Claude's SDK keeps the running total since the session opened, by
 * model, which each of its results says as its `modelUsage`.
 */
function spendInto(s, model, add) {
  const all = (s.modelsSpent ||= {});
  const was = all[model] || { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
  all[model] = Object.fromEntries(Object.entries(was).map(([k, v]) => [k, v + (add[k] || 0)]));
}
/** What a session's running totals by model grew by since `before`, each model that grew: a result's own, as Claude's adapter reads it. */
function grewSince(now, before) {
  const out = {};
  for (const [model, t] of Object.entries(now || {})) {
    const was = before?.[model] || {};
    const grew = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v - (was[k] || 0)]));
    if (Object.values(grew).some((v) => v > 0)) out[model] = grew;
  }
  return out;
}
/**
 * A session's model calls cost `usd` more: the figure Claude's adapter says (`usage_update`'s `cost`) is the running total
 * of the session's query — every call since it opened in this process, or since a `/clear` (`~cleared`) began it again.
 */
function costSoFar(s, usd) {
  s.costSpent = Math.round(((s.costSpent || 0) + usd) * 1e6) / 1e6;
  return { amount: s.costSpent, currency: "USD" };
}
// FAKE_ACP_MCP_CAPS: declare mcpCapabilities in initialize — "http" (can take HTTP MCP servers) or "none" (declares it cannot); unset = omit the field like an older agent.
// FAKE_ACP_PARAMS: behave like Cursor's parameterized model picker (only when the client asked for it in initialize).
// FAKE_ACP_RESUME_FAIL: session/resume fails, as for a session the agent no longer has. FAKE_ACP_RESUME_FAIL_GATE: a
// file; session/resume fails while it exists, for the session ids it names (any where it names none).
// FAKE_ACP_RESUME_GATE: a file; session/resume is answered once it is there (logged as asked at once).
// FAKE_ACP_LIST_GATE: a file; session/list is answered once it is there (logged as asked at once).
// FAKE_ACP_REOPENS_ON: a resumed session is on that model whatever it was set to before, and its answer says so.
// FAKE_ACP_FAIL_KIND: every prompt fails as Claude's adapter fails one, with this `errorKind`.
// FAKE_ACP_NO_MODELS: a session opens with no model to choose (no `models`, no model option).
// FAKE_ACP_FAIL_SAID: every prompt fails as Claude's adapter fails one, with these words for its details.
// FAKE_ACP_OVERFLOW_SEEDED: a prompt that carries the earlier conversation is refused as too long — a number above 1
// is the most tokens it says it takes, 200 under what it says it counted (the API's words). FAKE_ACP_CALLS
// names, for an open, the system prompt's append and Filament's MCP address it was given.
// FAKE_ACP_NO_LOAD: declare no `loadSession`, as an agent that cannot open a session again.
// FAKE_ACP_SESSION_CAPS: session methods to declare, comma-separated ("close,resume,fork"); FAKE_ACP_STEERING: declare
// live steering, as claude-agent-acp does; FAKE_ACP_CALLS: a JSONL file of the session methods it is sent, with
// its pid. FAKE_ACP_CLAUDE_VERSION: it names itself Claude's adapter at that version (`agentInfo`), whose sessions
// take variables of their own from 0.93.0 (profile.js `SESSION_ENV_FROM`).
// FAKE_ACP_CLAUDE: Claude's adapter's marks (`_meta.claudeCode`, its raw SDK messages when a session asks
// for them, message ids and tool names), in the scripted turns (`~work`, `~nested`, `~deepnest`, `~early`, `~background`,
// `~wake`, `~compact`, `~readcompact`, `~compactfail`, `~slowcompact <file>`, `~compacthang`, `~waitfor <file>`,
// `~compactfailwait <file>`, `~subcompact`, `~rfdsub`, `~rfdsub-bg`, `~hooked`: the HTTP hooks its settings give,
// POSTed around one Bash call, each answer in FAKE_ACP_CALLS as `hook`).
// `session/fork` and `session/delete`, where FAKE_ACP_SESSION_CAPS declares them: a fork as Claude's adapter makes one,
// open at once with the servers and options the fork request carries, as its adapter opens one (claude-agent-acp
// 0.93.0 `unstable_forkSession`), its answer what its session offered (modes in the session's current one, options), and
// kept to be resumed, holding what its session heard — a resume of it, still the fork, answered with those modes, in the one it is in, as
// its adapter answers a resume of a session it holds live (`getOrCreateSession`). A fork's prompt — the summary's, or one
// that weighs the person's message — asks its prompt hook first (`UserPromptSubmit`), as Claude Code asks it as each
// prompt starts, before its model's first call; FAKE_ACP_FORK_HOOKS_LOST ("1", or a file while it is there): a fork's
// hooks reach nobody, each failing as at an address no server answers, which Claude goes on past, and a cancel of it is
// said (`session/cancel`). Filament's summary instruction (HarnessV3-ACP AC5-4) is answered
// with what the session heard before it, in the shape asked for, its usage mostly read from the cache;
// FAKE_ACP_SUMMARY_TRIES: first it asks to edit a file, then writes one, runs a command and reads one through the
// client, each outcome in FAKE_ACP_CALLS (`summary: tried`), and with FAKE_ACP_SUMMARY_HOOKS a command's and a read's
// hook before a call, its decision (`hooks`), and the tools Filament's server listed it (`listed`); FAKE_ACP_SUMMARY_GATE: a file it waits for before it
// answers; FAKE_ACP_SUMMARY_READS_MS: it reads a file through the client for that long first, saying nothing
// meanwhile; FAKE_ACP_SUMMARY_FAIL: its prompt fails, overloaded; FAKE_ACP_TRANSCRIPT_FAIL: the compaction model's ask
// over a transcript (a call of Filament's own, its summarizer) fails, overloaded. FAKE_ACP_DELETE_MS: it takes this long over a
// `session/delete`, saying it in FAKE_ACP_CALLS as it answers.
// FAKE_ACP_SLOW_NEW_MS: session/new answers after this long, so a stop can come before the prompt.
// FAKE_ACP_HOLD_GATE: a folder; where it is set, `~slowstart` says nothing until `<gate>/slowstart` is there, and
// `~drip` drips until `<gate>/drip` is, in place of FAKE_ACP_SLOW_MS and FAKE_ACP_DRIP_MS: a test holds the stage
// it reads.
// FAKE_ACP_INIT_GATE: a file; initialize is answered once it is there. FAKE_ACP_SLOW_MODE_MS: session/set_mode answers
// after this long. FAKE_ACP_NEW_CRASH: the agent dies opening a session, saying why on stderr. `~thinking` (with
// FAKE_ACP_CLAUDE): Claude's estimate of its thinking before its words (one more while a Read runs), a sub-agent's
// task with its progress, a housekeeping task, and a shell left running in the background, which ends after the turn
// once `<FAKE_ACP_WAKE_GATE>/sh1` is there, a last estimate said between turns just before. `~slowtool`: words, then a
// command of the same model call that runs until FAKE_ACP_TOOL_GATE (a file) is there, or FAKE_ACP_TOOL_MS (12 s by
// default) where no gate is set, then its result and the last words; `~slowtool think`: a thought in place of the words.
// FAKE_ACP_SESSION_COMMANDS: each session publishes a command of its own too (`for-<session>`). `~deaf`: a turn that
// never ends, not even when cancelled. FAKE_ACP_DEAF_END: a file; once it is there a `~deaf` turn ends cancelled, as
// a stop that lands late does. FAKE_ACP_DEAF_OFF: a file; once it is there `~deaf` is no trigger, so a prompt that
// carries the earlier conversation's words runs as any other.
// FAKE_ACP_ARGV: a JSONL file each start appends the arguments it was given to. FAKE_ACP_HEADERS: one each start appends
// the headers Claude Code would send with its model calls to (ANTHROPIC_CUSTOM_HEADERS), null for none.
// FAKE_ACP_UNKNOWN_HELD: names, by commas, its program knows no tool by: each its `--excluded-tools` gives, it says into
// the session at each prompt as Copilot CLI does (1.0.114), a message of its own.
// `~lastwords`: words, then, once FAKE_ACP_EXIT_GATE (a file) is there, an edit, words and a word on stderr, and the
// agent exits (code 3): a test holds its output meanwhile, so Node says it exited before that is read (the bug report's
// X4).
// `~cursor`: Cursor's own tools as cursor-agent's ACP server streams them, each followed by its extension (AC2-2).
// `~elicit`, `~link`, `~link-done`, `~withdraw`, `~cursorask`, `~cursorplan`: questions to the person (AC2-4).
// FAKE_ACP_WITHDRAW_GATE: a file `~withdraw` waits for before it withdraws its question, and removes, so each
// withdrawal waits for its own.
// `~permwords`: two permissions, a command only its title names, then one said in words; `~permnoreject`: a call's
// permission offering no way to refuse; `~oddask`: a Cursor question and a form the card can't draw; `~permknown`: a
// permission naming a call announced before, in a status of its own; `~permended`: a permission for a call that ended.
// `~cursormcp <server> <tool>`: Cursor's call to an MCP server's tool and its question before the tool runs.
// Claude's own requests, as claude-agent-acp 0.76 sends them (AC3-2): `~permbash [command]`, `~permwrite`, `~permread`, `~permedit`
// (`~permwrite <path>`: a Write of that file; `~hears` after any of the three: refused, its turn takes what was queued
// while it asked, as Claude does at its next step, and says ` heard:<words>`; `~again`: refused, it asks once more),
// (an Edit of the session's README.md, with its diff as 0.76 sends it, as a Write's),
// `~permexit` (the plan it proposes, acted on as 0.76 does: its plain yes goes on, its fresh context starts over in
// bypassPermissions, published, and waits a moment for a mode set back, keep planning ends the turn cancelled;
// `twice`: the fresh context says its mode again once set back; `other`: a plan as another agent proposes one, its own
// yes and no, its yes moving it to the mode `says <mode>` names, said, else unsaid),
// `~permenter` (into its plan mode, published once allowed), `~permhand` (Filament's own hand, its memory search;
// `always`: no allow-once offered; a word: that tool of a server named filament), `~permalways` (no allow-once offered). `session/set_mode` is recorded, with its mode.
// `~gemini`, `~qoder`: a turn as Gemini CLI 0.44.1 and Qoder CLI 1.1.50 stream one (AC2-3). FAKE_ACP_LATE_REPLAY: a
// session/load answers at once and replays the session's history after its answer, as Gemini CLI does, for longer
// than Filament's quiet wait in steps far shorter than it; FAKE_ACP_REPLAY_GATE: a file the replay's lines after its
// first wait for, removed once they are written to the pipe. `~quiet`: a turn that goes silent after the dials before it (an
// edit, say) until session/cancel (AC2-5). `~apierror`: an API error Claude meets, as its adapter (0.76) sends one —
// its words as a message of their own, raw and as a chunk, then the prompt's failure with them; `~apierrorbare`: a
// failure without them; `~apierrorok`: no failure, the turn ends well. `~notice`: a model fallback's notice between
// two words, as claude-agent-acp 0.93 sends one — a `notice` update where the client declares notices (C21).
// Live steering as claude-agent-acp 0.76 takes it (`_session/steering`, AC3-1, under FAKE_ACP_STEERING): `~steerable`
// works, after the dials and a `~mcpcall` in its prompt, until words come into its turn, says them back
// (`heard:<words>`) and ends, unless they say `~again`. Under FAKE_ACP_CLAUDE, which declares prompt queueing as
// Claude's adapter does (HarnessV3-FailurePoints §7.2), a prompt sent while it works is words into it too: folded in at
// once, as at its next step — the prompt's echo (a raw user message), the answer of the prompt it joined (`end_turn`),
// and the turn goes on as the new prompt's. `~queue` (FAKE_ACP_CLAUDE): a turn of two steps — `~queue3`, three; with
// `~compactfirst`, Claude compacts its own context before the first; with `~compactat <call>`, before that call; with
// `~compactin <call>`, while that call runs, before what waits in its queue is folded in; with `~skillfirst <name>`, a
// call of Filament's skill tool that loaded the skill completed before any of them (outside a `~queue` turn: before a
// `~compactthen`) —
// each a call that runs until FAKE_ACP_QUEUE_GATE/<call> exists (`q1`, `q2`, `q3`), then its last words (`done`), then its result once
// <gate>/end exists. A prompt sent meanwhile waits in its queue: the next step folds it in (`heard:<words>`), and one
// still queued at the result runs next, a cycle of its own (`next:<words>`) — one whose words say `~failqueued` ends in
// an error, which fails it. With `~holds <n>`, its context holds n tokens as it starts. A cancel answers what waits
// cancelled and ends the turn there, its session keeping the steps it finished for a `/compact` and the prompt that
// carries it on (`kept:<steps>`), as a `~steps` turn's. FAKE_ACP_QUEUE_JOINS: an adapter no probe read, whose words
// folded in join the prompt the turn runs under, unanswered until the turn's result (`end_turn`) or a cancel
// (`cancelled`), the turn its own prompt's still. Once <gate>/fail exists, the step it waits on fails the prompt (a request refused), what waits
// staying queued. Once <gate>/lose exists at its result, the session's process dies before it takes what waits: each is
// answered as claude-agent-acp answers a prompt to a session it lost, unechoed, and the session is gone. FAKE_ACP_QODER_QUEUE declares prompt queueing as Qoder's CLI does (`_meta.qoder`), with no
// raw messages. FAKE_ACP_AGY_PROMPT declares Antigravity's own system channel (`_meta.antigravity.systemPrompt`, as
// 1.4.5 does), and FAKE_ACP_CALLS records what a session opens with there (`agySystem`). FAKE_ACP_CALLS records each prompt queued (`queued prompt`). Under FAKE_ACP_CLAUDE every
// prompt is echoed as its cycle takes it (a raw user message, `isReplay`, its text), and a prompt sent while another of
// its session runs that no turn folds in waits, as Claude's adapter queues it: it runs once the session's prompts are
// all answered, and a cancel answers it cancelled (HarnessV3-FailurePoints §7.3, FP-D5).
// `~steerlate`: a turn that has settled though its prompt's answer comes a while later (FAKE_ACP_LATE_MS, 600 by
// default), so words then are handed back. FAKE_ACP_CALLS records each steering with its words and idle behaviour.
// FAKE_ACP_COMMANDS_GATE: a file a new session's commands wait for, where they come a moment after it opens, so
// words sent before can't be told from one (HarnessV3-FailurePoints, the early-command race); a prompt says nothing
// until they're out, as an agent says its commands as its session opens, before it answers.
// FAKE_ACP_NO_COMMANDS: the agent says no commands (with the gate, its turns still wait for it).
// FAKE_ACP_CANCEL_GATE: a file a `~steerable` turn's cancel waits for before the turn ends, so words can come while
// it stops. FAKE_ACP_STEER_GATE: a file the answer to a steering waits for, its words already in the turn, so the host
// is still waiting on it when more come.
// A turn cancelled at its next step, as Cursor's CLI keeps one (AC-D6): `~steps` works in two steps, each a call
// (`c_step1`, `c_step2`) — the first ends once FAKE_ACP_STEP_GATE exists, the second a moment after. A cancel ends the
// turn cancelled (once FAKE_ACP_STEP_CANCEL_GATE exists, where it is set), and its session keeps what it did: its next prompt is answered `kept:<steps> heard:<words>`, the
// words after the prompt's last `---` (where they say `~failkept`, it fails instead). Each prompt spends STEP_USAGE.
// With `~stepreads <n>`, the first call's result is n characters. With `~holds <n>`, its context holds n tokens as it starts (`usage_update`); with `~stepcompact`, it then compacts its
// own context and hands its summary over (`compacting`), its context left at 31,000; a `/compact` the session is asked for
// after the cancel (FAKE_ACP_OWN_COMPACT) keeps what it did for the prompt that carries it on, as Claude Code compacts
// a cancelled turn's work in (the parity probe's `lineStep`). With `~stepplan`, the agent moves itself into its plan
// mode as it starts, as Claude's EnterPlanMode does. With `~keptcall <tool> <json>`, the prompt that carries it on after
// a cancel calls that tool of Filament's first, its answer said after the words heard (`mcp:<text>`). Under
// FAKE_ACP_STEERING it takes words steered in, and
// reads them as Claude Code reads a steer, once the call that runs as they come has ended: its echo of them (a raw
// user message) right after that call's end.
// Its account as claude-agent-acp 0.76 says it (AC3-6): FAKE_ACP_AUTH declares `_meta.authStatus` and pushes
// `_auth/status_update` once it has answered initialize — `max` (a Claude Max login), `none` (nobody signed in), `key`
// (an Anthropic API key), or an `authStatus` as JSON; FAKE_ACP_AUTH_DELAY_MS later where it is set (the adapter checks
// its login in the background, while the first turns run), and once FAKE_ACP_AUTH_GATE (a file) is there, which it
// removes once the word is written (`gateOpen`). `~limits`: the plan's windows as the adapter says them, the
// 5-hour in a `usage_update`'s `_claude/rateLimit` and the weekly (near its end) as a raw `rate_limit_event`
// (FAKE_ACP_CLAUDE), then words; `~spent`: the 5-hour window rejected, then the prompt's failure as a `rate_limit` —
// every prompt's, under FAKE_ACP_SPENT (an account whose plan is spent), and under FAKE_ACP_SPENT_ON every prompt that
// holds those words — this agent's alone, where a backup on its route takes the same prompt; with `~thinkfirst`, a
// thought before the failure, the agent at work on the prompt. `~holds <n>`: the context holds n tokens of
// its 200,000-token window as the turn ends (AC5-3). `~counted <name>`: the turn's result names the models that
// counted it — <name>, which read the conversation, and a helper (HarnessV4_Tasks C19).
// A prompt of `/usage`, as claude-agent-acp 0.87 answers it (FAKE_ACP_CLAUDE): Claude Code's report, which no model
// reads — its figures on the raw message that carries it (`usage_report`), then its words. FAKE_ACP_USAGE: the report's
// `rate_limits` as JSON, `fail` for a prompt that fails, or `none` for words with no report on their message (Claude
// Code's answer when it leaves the plan's figures out, as it sometimes does when asked again soon); without it, none (a
// login whose plan Claude Code can't read). FAKE_ACP_USAGE_MS: the report comes this much later; FAKE_ACP_USAGE_GATE: once
// this file is there, removed once the prompt's answer is written (`gateOpen`); FAKE_ACP_USAGE_TAIL_MS:
// its words and the prompt's answer trail the report this much, as Claude Code's did by four seconds on a real Max login
// (2026-10-10). FAKE_ACP_CALLS: `/usage`, with whether its session keeps a transcript (`persist`, its open's
// `persistSession`). FAKE_ACP_INIT_EXIT_MS: the agent ends this long after its handshake, a word on stderr first.
// The agent's own compaction asked for (AC5-5), under FAKE_ACP_OWN_COMPACT: each session publishes `compact` as
// Claude's adapter does, and a prompt of `/compact [what to keep]` compacts the session as the adapter says a manual
// one (`compacting`, below) — the session then holding a summary of what it heard (FAKE_ACP_CALLS: `own compact`, with
// what it was told to keep). `fail`: it fails as the adapter says one ("Not enough messages to compact."); `keeps`: it
// compacts 180,000 tokens to 175,000; `refuse`: the prompt fails before any compaction starts, as an adapter fails a
// request (an internal error), the session as it was.
// FAKE_ACP_KEPT_ANSWER: each echo's answer is a raw message of the model's too, by a uuid of its own (after a call of
// its own, so, with `~keptcall`), and `/compact` keeps the newest whole outside its summary, its boundary naming it, as
// Claude Code 2.1.300 keeps its newest answer.
// FAKE_ACP_OWN_COMPACT_GATE: a file it waits for before it compacts, a session/cancel meanwhile ending the prompt
// cancelled.
// How Claude's adapter says its compaction (AC2-1, AC5-7), each of the SDK's raw messages first (the adapter forwards
// one before it reads it): from 0.87, ACP's `compaction_update` to a client that declares `session.compaction` — its
// start, its end with the summary it kept (streamed before the end as `compaction_summary_chunk`s under
// FAKE_ACP_COMPACT_CHUNKS), its end again once the boundary's figures came, which the adapter keeps for AIR — and to
// one that does not, its call named `compact`, the figures in its `rawOutput` (FAKE_ACP_COMPACT_FORM=tool: so,
// whatever the client declared); FAKE_ACP_COMPACT_FORM=0.76: 0.76's call, marked `_meta.contextCompaction`. Then the
// usage it refreshes. `{ kept }`: the uuids of the messages it kept whole outside its summary, which its boundary
// names (`preserved_messages`), as Claude Code 2.1.300's does.
const compacting = (sessionId, name, raw, manual) => {
  // Each compaction named anew, as Claude's adapter names one by its SDK message's uuid.
  const id = `${name}-${Math.random().toString(36).slice(2, 8)}`;
  const asked = process.env.FAKE_ACP_COMPACT_FORM;
  const declared = !!clientCaps.session?.compaction && typeof clientCaps.session.compaction === "object";
  const form = asked === "0.76" ? "0.76" : asked === "tool" || !declared ? "tool" : "update";
  // FAKE_ACP_COMPACT_NO_ID: its `compaction_update`s name no compaction, as an agent that sends no id for one.
  const named = process.env.FAKE_ACP_COMPACT_NO_ID ? {} : { compactionId: id };
  const meta = (more = {}) => (form === "0.76" ? { _meta: { contextCompaction: { version: 1, ...more }, claudeCode: { toolName: "compact" } } } : { _meta: { claudeCode: { toolName: "compact" } } });
  return {
    start() {
      raw({ type: "system", subtype: "status", status: "compacting", uuid: id });
      if (form === "update") notify(sessionId, { sessionUpdate: "compaction_update", ...named, status: "in_progress" });
      else notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, title: "Compact conversation", kind: "think", status: "in_progress", ...meta(manual ? { trigger: "manual" } : {}) });
    },
    // `{ pre, post, ms, summary, kept? }` for one that completed, `{ error }` for one that failed.
    end(how) {
      if (how.error) {
        raw({ type: "system", subtype: "status", status: null, compact_result: "failed", compact_error: how.error, uuid: `${id}_r` });
        if (form === "update") return notify(sessionId, { sessionUpdate: "compaction_update", ...named, status: "failed", error: how.error });
        return notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed", content: [{ type: "content", content: { type: "text", text: `Compaction failed: ${how.error}` } }], rawOutput: { error: how.error }, ...meta({ error: how.error }) });
      }
      const chunked = form === "update" && !!process.env.FAKE_ACP_COMPACT_CHUNKS;
      if (chunked) for (const part of how.summary.match(/[\s\S]{1,24}/g) || []) notify(sessionId, { sessionUpdate: "compaction_summary_chunk", ...named, content: { type: "text", text: part } });
      raw({ type: "system", subtype: "status", status: null, compact_result: "success", uuid: `${id}_r` });
      if (form === "update") notify(sessionId, { sessionUpdate: "compaction_update", ...named, status: "completed", ...(chunked ? {} : { summary: [{ type: "text", text: how.summary }] }) });
      else notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", ...meta() });
      const preserved = how.kept?.length ? { preserved_messages: { anchor_uuid: `${id}_s`, uuids: how.kept } } : {};
      raw({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: manual ? "manual" : "auto", pre_tokens: how.pre, post_tokens: how.post, duration_ms: how.ms, ...preserved }, uuid: `${id}_b` });
      const facts = { trigger: manual ? "manual" : "automatic", preTokens: how.pre, postTokens: how.post, durationMs: how.ms };
      if (form === "update") notify(sessionId, { sessionUpdate: "compaction_update", ...named, status: "completed" });
      else notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, rawOutput: facts, ...meta(facts) });
      notify(sessionId, { sessionUpdate: "usage_update", used: how.post, size: 200000 });
    },
  };
};
const wantsRaw = (cfg, message) => cfg === true || (Array.isArray(cfg) && cfg.some((f) => f.type === message.type && (f.subtype === undefined || f.subtype === message.subtype)));
const AUTH = { max: { kind: "account", label: "Claude Max", account: { plan: "max", email: "dev@example.com", organization: "Example Org" } }, none: { kind: "none", label: "Not logged in" }, key: { kind: "api_key", label: "Anthropic API key", detail: "env" } };
// A login kept in its folder, as claude-agent-acp keeps one in CLAUDE_CONFIG_DIR (AC3-7), under FAKE_ACP_HOME_LOGIN:
// signed in where `<CLAUDE_CONFIG_DIR>/.fake-login` holds its status. Run with `--cli auth login --claudeai` (or
// `--console`), as a client runs its terminal sign-in, it signs in there and exits 0 (FAKE_ACP_LOGIN_EXIT: another
// code, signing nobody in; `wait`, waiting for the person until it is stopped). It offers those two ways to a client
// that declares `auth.terminal`, and no other (the adapter's 0.9x names no way `authenticate` takes), declares `logout` (which clears the folder's login and says so), and refuses a session
// where nobody is signed in, as the adapter does.
const homeLogin = process.env.FAKE_ACP_HOME_LOGIN ? join(process.env.CLAUDE_CONFIG_DIR || ".", ".fake-login") : null;
if (homeLogin && process.argv.includes("--cli")) {
  if (process.env.FAKE_ACP_LOGIN_EXIT === "wait") {
    process.stdout.write("Open the page this prints to sign in\r\n");
    setInterval(() => {}, 60_000);
    await new Promise(() => {});
  }
  const code = Number(process.env.FAKE_ACP_LOGIN_EXIT || 0);
  process.stdout.write(`Signing in to the fake Claude in ${process.env.CLAUDE_CONFIG_DIR || "its usual folder"}\r\n`);
  if (!code) writeFileSync(homeLogin, JSON.stringify(process.argv.includes("--console") ? AUTH.key : AUTH.max));
  await new Promise((r) => setTimeout(r, 50));
  process.exit(code);
}
const TERMINAL_WAYS = [
  { id: "claude-ai-login", name: "Claude Subscription", description: "Use Claude subscription ", type: "terminal", args: ["--cli", "auth", "login", "--claudeai"] },
  { id: "console-login", name: "Anthropic Console", description: "Use Anthropic Console (API usage billing)", type: "terminal", args: ["--cli", "auth", "login", "--console"] },
];
const homeAuth = () => (existsSync(homeLogin) ? JSON.parse(readFileSync(homeLogin, "utf8")) : AUTH.none);
// FAKE_ACP_KEY_TAKES, beside FAKE_ACP_KEY_VAR: the one key it takes. It then says who it runs as — that key's owner
// where the variable holds it, nobody with another or with none — and opens a session with that key alone.
const keyVar = process.env.FAKE_ACP_KEY_VAR || "";
const keyTakes = process.env.FAKE_ACP_KEY_TAKES || "";
const keyStatus = keyVar && keyTakes ? (process.env[keyVar] === keyTakes ? { kind: "api_key", label: "Fake API key" } : AUTH.none) : null;
const authStatus = keyStatus || (homeLogin ? homeAuth() : process.env.FAKE_ACP_AUTH ? AUTH[process.env.FAKE_ACP_AUTH] || JSON.parse(process.env.FAKE_ACP_AUTH) : null);
// Its own ways to sign in (AC3-7, the review of 11-10: an agent of ACP's registry that names no way a client runs in a
// terminal): FAKE_ACP_AUTH_METHODS, JSON, declares those methods in place of its others — one carrying Zed's older
// `_meta["terminal-auth"]` only to a client that declares it, as Claude's adapter and Qoder do. `authenticate` signs it
// in after FAKE_ACP_AUTHENTICATE_MS, writing FAKE_ACP_SIGNED_IN (a file: a session is refused "Authentication required"
// until it is there); FAKE_ACP_AUTHENTICATE=fail refuses it, `wait` never answers it. FAKE_ACP_KEY_VAR names the
// variable it reads a key from: a session is refused until it is set. FAKE_ACP_CALLS records each `authenticate` with its
// method, and its start with whether that variable was set (`keyed`) — never its value.
const ownWays = process.env.FAKE_ACP_AUTH_METHODS ? JSON.parse(process.env.FAKE_ACP_AUTH_METHODS) : null;
const signedOutHere = () => (!!process.env.FAKE_ACP_SIGNED_IN && !existsSync(process.env.FAKE_ACP_SIGNED_IN)) || (!!keyVar && (keyTakes ? process.env[keyVar] !== keyTakes : !process.env[keyVar]));
// FAKE_ACP_AGY: its login and its models as Antigravity's ACP server has them (agy_acp_server 1.4.5, read on 11-11). At
// its start it declares its four ways with no type — `authenticate` carries each out —, ACP's `logout` and its plan's
// tier (`_meta.antigravity`), and never who it runs as, at its start or after. Signed in (FAKE_ACP_SIGNED_IN, which its
// `logout` removes), a session opens with its plan's tier by name, one model to choose (`gemini-3.8-flash`), its
// thinking level as an option of its own (`thinking_level`, category `thought_level`: low, medium, high — high as it
// opens), its modes, and that model at each level in the classic list. FAKE_ACP_CALLS records each option a session is
// set to (`session/set_config_option`, with its `configId` and `value`) and its `logout`.
const agy = !!process.env.FAKE_ACP_AGY;
// FAKE_ACP_AGY_STEER: agy 1.5 as read live on 1.5.14 and probed offline on 1.5.15, the version it names itself at its
// start: in a `~agysteer` turn a prompt
// sent while it works takes the turn over — the running prompt is answered at once (`end_turn`, what it spent so far)
// and the work goes on as the new one's, which says the words back (`heard:<words>`) and ends, unless they say
// `~again`; with `~agymcp <server>_<tool>` in them, it makes that call first (`agyMcpCall`). With `~agycall <tool> <json>` its steps are calls of Filament's tools, and a prompt that takes the turn
// over takes one such step before its answer. With `~ask` the turn first asks before a command (`run_command`, as agy asks): a prompt sent while that
// question waits is refused, as agy refuses one. With `~askslow` it announces the command once FAKE_ACP_AGY_ASK_GATE (a
// file) is there and asks 150 ms later, refusing a prompt meanwhile too, as one that comes after it chose to ask. A prompt
// whose words say `~agyrefuse` is refused with no question on the way.
// FAKE_ACP_CALLS records each such prompt (`agy prompt`, `prompt while asking`, or `agy refused`) and the question's
// answer (`agy answered`). FAKE_ACP_AGY_VERSION: the version it names itself instead (an agy before 1.5.15, which runs no folder's
// hooks).
const agySteers = !!process.env.FAKE_ACP_AGY_STEER;
// FAKE_ACP_GROK: `~grokcall` plays Grok Build 1.0.96's own tools as it runs them over ACP, the hooks of the plugins its
// session was opened with (`_meta.pluginDirs`) first.
const grokCalls = !!process.env.FAKE_ACP_GROK;
// The model the process was started on, as Cursor's and Grok's take `--model`.
const ranModel = () => (process.argv.includes("--model") ? process.argv[process.argv.indexOf("--model") + 1] : "fake-default");
// Grok Build's classic list: each model with the window it sizes its own context to (`_meta.totalContextTokens`, 1.0.96
// and 2.0.15 alike), the one it runs on among them.
const grokModels = () => [...new Set([ranModel(), "fake-a", "fake-b"])].map((id) => ({ modelId: id, name: id, _meta: { totalContextTokens: 500_000, agentType: "grok-build-plan" } }));
// FAKE_ACP_GROK=2 plays Grok Build 2.0 (its unified build): its own steps whose hook `ask` it refuses outright, its
// model reading the hook's reason as the call's result while its turn goes on (probed offline on 2.0.15).
const GROK2_ASK_REFUSED = new Set(["ask_user_question", "todo_write", "Execute", "CreateGoal", "UpdateGoal", "get_command_or_subagent_output", "GetMcpTools", "ListMcpResources", "FetchMcpResource", "enter_plan_mode", "SwitchMode", "CreatePlan", "send_feedback"]);
const grok2 = process.env.FAKE_ACP_GROK === "2";
/** Grok Build's own tools `~grokcall` plays: its ACP kind, its own kind, whether it reads only, its title. */
const GROK_TOOLS = {
  read_file: { kind: "read", own: "read", ro: true, title: (i) => `Read \`${i.target_file}\`` },
  list_dir: { kind: "other", own: "list", ro: true, title: (i) => `List \`${i.target_directory}\`` },
  grep: { kind: "search", own: "search", ro: true, title: (i) => String(i.pattern) },
  web_search: { kind: "search", own: "web_search", ro: true, title: (i) => `Web search: "${i.query}"` },
  todo_write: { kind: "think", own: "plan", ro: true, title: () => "Updating plan" },
  send_feedback: { kind: "other", own: "feedback", ro: true, title: () => "Feedback draft" },
  CreateGoal: { kind: "other", own: "goal", ro: true, title: (i) => `Create Goal (${i.objective})` },
  Execute: { kind: "other", own: "execute_code", ro: true, title: () => "Execute code" },
  run_terminal_command: { kind: "execute", own: "execute", ro: false, title: (i) => `Execute \`${i.command}\`` },
  use_tool: { kind: "other", own: "use_tool", ro: false, title: (i) => String(i.tool_name) },
  spawn_subagent: { kind: "other", own: "spawn_subagent", ro: false, title: (i) => `Task: ${i.description}` },
  ask_user_question: { kind: "other", own: "ask_user", ro: true, title: (i) => `Ask: ${i.questions?.[0]?.question ?? ""}` },
  // Its ways out of plan mode, each sending the client its plan exit: 1.0.96's exit_plan_mode, and 2.0's CreatePlan and
  // SwitchMode, which 2.0 announces with no word of its own, titled by their names (`bare`).
  exit_plan_mode: { kind: "other", own: "exit_plan", ro: true, title: () => "Exit Plan Mode", exits: true },
  CreatePlan: { kind: "think", ro: true, bare: true, exits: true },
  SwitchMode: { kind: "other", ro: true, bare: true, exits: true },
};
/**
 * The plan file 2.0's CreatePlan writes, as its plan exit carries it (`planContent`): its name, overview and to-dos as
 * front matter over the plan (probed offline on 2.0.15). @param {any} i
 */
const grokPlanFile = (i) =>
  `---\nname: ${i.name ?? ""}\noverview: ${i.overview ?? ""}\ntodos:\n${(i.todos || []).map((t) => `  - id: ${t.id}\n    content: ${t.content}\n    status: pending\n`).join("")}isProject: false\n---\n\n${i.plan ?? ""}`;
/**
 * The first HTTP hook before a call among the plugins a Grok session was opened with (`hooks/hooks.json` in each),
 * posted the call as Grok Build posts it (its fields in its own spelling and in Claude Code's, the call's id as its
 * stream says it): its answer's decision and reason, and the hook's name as Grok titles it. Null where none is reached,
 * or answers otherwise than 2xx JSON: Grok goes on as its own rules say (fails open).
 * @param {any} s @param {string} tool @param {any} input @param {string} sessionId @param {string} id
 */
const grokHook = async (s, tool, input, sessionId, id) => {
  // FAKE_ACP_GROK_HOOK_FAILS: every hook fails, as one that times out does, leaving each call to Grok's own rules.
  if (process.env.FAKE_ACP_GROK_HOOK_FAILS === "1") return null;
  for (const dir of s.plugins || []) {
    let hook = null;
    try {
      hook = JSON.parse(readFileSync(join(dir, "hooks", "hooks.json"), "utf8"))?.hooks?.PreToolUse?.[0]?.hooks?.[0];
    } catch {
      continue;
    }
    if (hook?.type !== "http" || typeof hook.url !== "string") continue;
    try {
      const r = await postJson(hook.url, JSON.stringify({ hookEventName: "PreToolUse", sessionId, toolName: tool, toolUseId: id, toolInput: input, permissionMode: "default", hook_event_name: "PreToolUse", session_id: sessionId, tool_name: tool, tool_use_id: id, tool_input: input, permission_mode: "default" }));
      const said = r.status >= 200 && r.status < 300 ? JSON.parse(r.text) : null;
      return said ? { decision: String(said.decision || ""), reason: String(said.reason || ""), name: `plugin/${dir.split(/[\\/]/).pop()}/hooks:pre_tool_use[0].hooks[0]` } : null;
    } catch {
      return null;
    }
  }
  return null;
};
/** What agy 1.5 says a prompt spent: its input beside what it read from its cache, and their total. @param {number} input @param {number} output */
const agySpent = (input, output) => ({ inputTokens: input, outputTokens: output, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 0, totalTokens: input + output });
/** One of agy's words. @param {string} sessionId @param {string} words */
const agySays = (sessionId, words) => notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: words } });
const AGY_WAYS = [
  { id: "oauth-personal", name: "Log in with Google", description: "Log in with your Google account" },
  { id: "oauth-business", name: "Log in with Gemini Enterprise", description: "Log in with your Gemini Enterprise account" },
  { id: "gemini-api-key", name: "Gemini API key", description: "Use an API key with Gemini Developer API" },
  { id: "agent-platform", name: "Gemini Enterprise Agent Platform", description: "Use Gemini Enterprise Agent Platform (formerly Vertex AI) with Application Default Credentials or an API key" },
];
const AGY_MODES = [{ id: "default", name: "Default", description: "Default permission prompt flow" }, { id: "auto_edit", name: "Auto Edit", description: "Auto-approve file edit tools" }, { id: "yolo", name: "YOLO", description: "Auto-approve all tools" }];
const AGY_LEVELS = ["low", "medium", "high"];
const agyOpts = (su) => [
  { currentValue: "gemini-3.8-flash", options: [{ value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }], id: "model", name: "Model", category: "model", type: "select" },
  { currentValue: su?.config?.thinking_level || "high", options: AGY_LEVELS.map((l) => ({ value: l, name: l[0].toUpperCase() + l.slice(1) })), id: "thinking_level", name: "Thinking Level", category: "thought_level", type: "select" },
  { currentValue: su?.config?.mode || "default", options: AGY_MODES.map((x) => ({ value: x.id, name: x.name, description: x.description })), id: "mode", name: "Session Mode", category: "mode", type: "select" },
];
const agySession = (id, su) => ({ sessionId: id, modes: { currentModeId: su?.config?.mode || "default", availableModes: AGY_MODES }, configOptions: agyOpts(su), models: { availableModels: [...AGY_LEVELS].reverse().map((l) => ({ modelId: `gemini-3.8-flash-${l}`, name: `Gemini 3.8 Flash (${l[0].toUpperCase() + l.slice(1)})`, description: `gemini-3.8-flash-${l}` })), currentModelId: `gemini-3.8-flash-${su?.config?.thinking_level || "high"}` }, _meta: { antigravity: { tier: { name: "Google AI Plus", id: "g1-plus-tier", upgradeUri: "https://antigravity.google/g1-upgrade" } } } });
/**
 * What an open was given: Claude's system prompt's append and whether its prompt is recorded (`snapshot`), its
 * settings, Filament's MCP address (the server named Filament, else the first with an address), the other servers by
 * name and transport (`servers`, only when there are any), those of them given an Authorization header (`authed`, by
 * name: never its value), those given at Filament's connector door (`doors`, their addresses) and the added folders
 * (`dirs`, only when there are any).
 */
// Filament's own server over stdio: its relay, given Filament's address in its variable (toolset.js `relayServer`).
const ownStdio = (p) => (p?.mcpServers || []).find((x) => x && !x.url && x.name === "filament" && Array.isArray(x.args)) || null;
const ownUrl = (p) => ((p?.mcpServers || []).find((x) => x && x.url && x.name === "filament") || (p?.mcpServers || []).find((x) => x && x.url))?.url || ownStdio(p)?.env?.find((e) => e.name === "FILAMENT_RELAY_ADDRESS")?.value;
const others = (p) => (p?.mcpServers || []).filter((x) => x && x.name !== "filament").map((x) => `${x.name}:${x.url ? x.type || "http" : "stdio"}`);
const authed = (p) => (p?.mcpServers || []).filter((x) => x && x.name !== "filament" && (x.headers || []).some((h) => String(h?.name).toLowerCase() === "authorization")).map((x) => x.name);
const doors = (p) => (p?.mcpServers || []).filter((x) => x && x.name !== "filament" && /\/mcp\/c\//.test(String(x.url || ""))).map((x) => x.url);
// The HTTP hooks a session's settings give Claude Code (`settings.hooks`), which a `~hooked` turn POSTs.
const hooksOf = (p) => p?._meta?.claudeCode?.options?.settings?.hooks ?? null;
const given = (p) => ({ ...(p?._meta?.claudeCode?.options?.persistSession != null ? { persist: p._meta.claudeCode.options.persistSession } : {}), ...(p?._meta?.systemPrompt?.append ? { system: p._meta.systemPrompt.append } : {}), ...(p?._meta?.antigravity?.systemPrompt ? { agySystem: p._meta.antigravity.systemPrompt.append ?? null, ...("snapshot" in p._meta.antigravity.systemPrompt ? { agySnapshot: true } : {}) } : {}),...(p?._meta?.systemPrompt && "snapshot" in p._meta.systemPrompt ? { snapshot: p._meta.systemPrompt.snapshot } : {}),...(p?._meta?.claudeCode?.options?.settings ? { settings: p._meta.claudeCode.options.settings } : {}), ...(p?._meta?.claudeCode?.options?.disallowedTools ? { disallowed: p._meta.claudeCode.options.disallowedTools } : {}), ...(p?._meta?.claudeCode?.options?.env ? { env: p._meta.claudeCode.options.env } : {}), ...(ownUrl(p) ? { mcpUrl: ownUrl(p) } : {}), ...(others(p).length ? { servers: others(p) } : {}), ...(authed(p).length ? { authed: authed(p) } : {}), ...(doors(p).length ? { doors: doors(p) } : {}), ...(p?.additionalDirectories?.length ? { dirs: p.additionalDirectories } : {}), ...(p?._meta?.pluginDirs ? { pluginDirs: p._meta.pluginDirs } : {}) });
/**
 * Claude Code connects to the MCP servers a session opens with — new, loaded or resumed — before it answers the open:
 * the handshake, then the tool list, whose length the session's prompts log.
 */
// A session's MCP handshake over node:http, each request on a socket of its own that closes with it: an agent that
// exits right after (`~lastwords`) leaves no pooled fetch socket behind for Node's exit on Windows to trip over (the
// libuv `UV_HANDLE_CLOSING` assertion, seen under the full suite's load).
const postJson = (url, body, signal = undefined, head = {}) => new Promise((resolve, reject) => { const req = httpRequest(url, { method: "POST", agent: false, ...(signal ? { signal } : {}), headers: { "content-type": "application/json", accept: "*/*", "content-length": Buffer.byteLength(body), ...head } }, (res) => { let text = ""; res.setEncoding("utf8"); res.on("data", (c) => (text += c)); res.on("end", () => resolve({ status: res.statusCode, text, headers: res.headers })); res.on("error", reject); }); req.on("error", reject); req.end(body); });
// An MCP server over HTTP as an agent's program reaches one: initialized, its session then named on each request (as
// Filament's door asks, http/mcp-connector.js). → its requests, each answered whole.
const overHttp = async (url) => { const init = await postJson(url, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } } })); const session = init.headers?.["mcp-session-id"]; const head = session ? { "mcp-session-id": String(session) } : {}; await postJson(url, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), undefined, head); let id = 1; return (method, params) => postJson(url, JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }), undefined, head).then((r) => JSON.parse(r.text)); };
// Over stdio, as an agent starts a server it is given so: the program with its arguments and variables, its messages a
// line each — the handshake, the tool list, then its input closed, which ends it.
const viaStdio = (server) => new Promise((resolve) => { const child = spawn(server.command, server.args, { env: { ...process.env, ...Object.fromEntries((server.env || []).map((e) => [e.name, e.value])) }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true }); let buf = ""; const got = []; const wanted = 2; child.stdout.setEncoding("utf8"); child.stdout.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) got.push(JSON.parse(line)); } if (got.length === 1 && !child.listed) { child.listed = true; child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n"); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n"); } if (got.length >= wanted) child.stdin.end(); }); child.on("error", () => resolve(got)); child.on("close", () => resolve(got)); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } } }) + "\n"); });
// A tool's call to a server the agent started over stdio, as an agent makes one: the handshake, then `tools/call`, its
// answer the message that answers it — or, where none comes within FAKE_ACP_RELAY_MS (20 s), an error that says so.
// Cancelled (`signal`), the server is stopped.
const callViaStdio = (server, name, args, signal) => new Promise((resolve) => {
  const child = spawn(server.command, server.args, { env: { ...process.env, ...Object.fromEntries((server.env || []).map((e) => [e.name, e.value])) }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  let buf = "";
  let done = false;
  const end = (r) => { if (done) return; done = true; clearTimeout(timer); child.stdin.end(); resolve(r); };
  const timer = setTimeout(() => end({ error: { message: "the server gave no answer" } }), Number(process.env.FAKE_ACP_RELAY_MS) || 20000);
  signal?.addEventListener("abort", () => { child.kill(); end({ error: { message: "cancelled" } }); });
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
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }) + "\n");
      } else if (msg.id === 2) end(msg);
    }
  });
  child.on("error", (e) => end({ error: { message: e.message } }));
  child.on("close", () => end({ error: { message: "the server closed with no answer" } }));
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } } }) + "\n");
});
// A call of one of Filament's own tools over the MCP server the session was given: over stdio where it was given so
// (`callViaStdio`), else posted to its address — its answer, or `{ error }` where none came. Cancelled (`signal`).
const askFilament = (su, name, args, signal) =>
  su.mcpStdio
    ? callViaStdio(su.mcpStdio, name, args, signal)
    : su.mcpUrl
      ? fetch(su.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }), ...(signal ? { signal } : {}) }).then((x) => x.json()).catch((e) => ({ error: { message: e.message } }))
      : Promise.resolve({ error: { message: "no MCP server" } });
const connectMcp = async (su) => { if (su?.mcpStdio) { const got = await viaStdio(su.mcpStdio); su.mcpVia = "stdio"; su.mcpInit = got.find((m) => m.id === 1)?.result ? 200 : 0; su.mcpSaid = got.find((m) => m.id === 1)?.result?.instructions ?? null; su.mcpList = got.find((m) => m.id === 2)?.result?.tools || []; su.mcpTools = su.mcpList.length; return; } if (!su?.mcpUrl) return; try { const r = await postJson(su.mcpUrl, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } } })); su.mcpInit = r.status; try { su.mcpSaid = JSON.parse(r.text).result?.instructions ?? null; } catch {} const l = await postJson(su.mcpUrl, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })); su.mcpList = JSON.parse(l.text).result?.tools || []; su.mcpTools = su.mcpList.length; } catch { su.mcpInit = 0; } };
// `FAKE_ACP_SEEN`: a JSONL file of what the agent's program was handed, for the parity harness (src/core/parity/
// harness.js): what a session opened with (`open`: its system-prompt append, Claude's options, the tools Filament's
// server listed), each prompt (`prompt`, `running` where one came while a turn ran), each permission answer
// (`permission`), each answer to a question it put to the person (`question`: `~elicit`'s form, `~cursorask`'s
// questions) and each answer of Filament's tools (`answer`); under FAKE_ACP_SERVED, every server a session opened
// with, whole (`served`), and each answer of a chat server's tool (`served-answer`, `~servercall`).
/** A head of the prompt Filament carries a cancelled turn on with (core/relay-words.js `carryOnPrompt`). */
const CARRY_ON_HEAD = /\n\n--- [0-9a-f]{8}(?: \d+ of \d+: [^\n]*)? ---\n/;
const seen = (what, sessionId, extra = {}) => process.env.FAKE_ACP_SEEN && appendFileSync(process.env.FAKE_ACP_SEEN, JSON.stringify({ what, sessionId, ...extra }) + "\n");
/** A tool's parameters' descriptions by their path (`tasks[].goal` for a property of an array's items). */
const paramsOf = (schema, at = "", out = {}) => { for (const [k, v] of Object.entries(schema?.properties || {})) { const p = at ? `${at}.${k}` : k; if (typeof v?.description === "string") out[p] = v.description; paramsOf(v, p, out); if (v?.items) paramsOf(v.items, `${p}[]`, out); } return out; };
/** Filament's tools as a session's server listed them: each name, whether it is marked to load up front, its words. */
const listed = (su) => (su?.mcpList || []).map((t) => ({ name: t.name, upfront: t._meta?.["anthropic/alwaysLoad"] === true, description: t.description || "", params: paramsOf(t.inputSchema) }));
/** How long a server's list may take (`servedOf`), ms. */
const LIST_MS = 20_000;
/** A promise's value, or an error past `ms`. */
const within = (ms, p) => new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} s`)), ms); p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); }); });
/** A tool as a server listed it, whole: its name, words and schema, and whether it is marked to load up front. */
const toolServed = (t) => ({ name: t.name, description: t.description ?? "", inputSchema: t.inputSchema ?? null, alwaysLoad: t._meta?.["anthropic/alwaysLoad"] === true });
/**
 * `FAKE_ACP_SERVED`: each MCP server a session opens with, listed as an agent's program lists it — Filament's own (its
 * list as `connectMcp` read it), and each of the chat's at Filament's door, over HTTP or Filament's relay — and logged
 * whole (`served`). What its program puts before its model of them is the parity harness's to play from the agent's
 * probed limits (core/model-tools.js, s6 g-contract). Filament's own carries its address, whose token names what
 * Filament holds of its tools for the session.
 */
const servedOf = (p, su) => Promise.all((p?.mcpServers || []).filter((x) => x?.name).map(async (x) => { const own = x.name === "filament"; let tools = null; let problem = null; try { tools = own && su?.mcpList ? su.mcpList : await within(LIST_MS, x.url ? overHttp(x.url).then((ask) => ask("tools/list", {})).then((r) => r.result?.tools ?? null) : x.command ? viaStdio(x).then((got) => got.find((m) => m.id === 2)?.result?.tools ?? null) : Promise.resolve(null)); } catch (e) { problem = e.message; } return { name: x.name, transport: x.url ? "http" : "stdio", entry: {}, ...(own && su?.mcpUrl ? { address: su.mcpUrl } : {}), tools: Array.isArray(tools) ? tools.map(toolServed) : null, ...(Array.isArray(tools) ? {} : { problem: problem || "no tool list" }) }; }));
/** One call of a tool of a server the session opens with, over its own transport: its answer, or `{ error }`. */
const callServer = (x, name, args) => (!x ? Promise.resolve({ error: { message: "no such server" } }) : x.url ? overHttp(x.url).then((ask) => ask("tools/call", { name, arguments: args })).catch((e) => ({ error: { message: e.message } })) : callViaStdio(x, name, args));
/** What a session opens with besides its folder, as the parity harness reads it. */
const openedWith = (p, su) => { const o = p?._meta?.claudeCode?.options || {}; return { cwd: p?.cwd ?? null, dirs: p?.additionalDirectories || [], mcpInstructions: su?.mcpSaid ?? null, system: p?._meta?.systemPrompt?.append ?? p?._meta?.antigravity?.systemPrompt?.append ?? null, claude: p?._meta?.claudeCode ? { disallowedTools: o.disallowedTools || [], tools: o.tools ?? null, env: o.env || {}, settings: o.settings || null } : null, disableBuiltInTools: !!p?._meta?.disableBuiltInTools, servers: (p?.mcpServers || []).map((x) => x?.name), tools: listed(su), config: heldArgs() }; };
/**
 * The tools of its own its command line holds back, by the option that names them — Copilot CLI's `--excluded-tools`
 * as one list (`=a,b`), Qoder's `--disallowed-tools` once a tool —, as the parity harness reads a session's config
 * (test/parity/tools.js `heldByConfig`); null where it names none.
 */
const heldArgs = () => {
  const a = process.argv;
  /** @type {Record<string, string[]>} */
  const held = {};
  for (let i = 0; i < a.length; i++) {
    const [opt, value] = a[i].includes("=") ? [a[i].slice(0, a[i].indexOf("=")), a[i].slice(a[i].indexOf("=") + 1)] : [a[i], a[i + 1]];
    if (opt !== "--excluded-tools" && opt !== "--disallowed-tools") continue;
    held[opt] = [...(held[opt] || []), ...String(value || "").split(",").filter(Boolean)];
  }
  return Object.keys(held).length ? held : null;
};
const call = (method, sessionId, extra = {}) => process.env.FAKE_ACP_CALLS && appendFileSync(process.env.FAKE_ACP_CALLS, JSON.stringify({ method, sessionId, pid: process.pid, ...extra }) + "\n");
/** Whether session/resume fails for session `id`: always (FAKE_ACP_RESUME_FAIL), or while the gate file is there, for the sessions it names (any where it names none). @param {string} id */
const resumeFails = (id) => {
  const gate = process.env.FAKE_ACP_RESUME_FAIL_GATE;
  if (process.env.FAKE_ACP_RESUME_FAIL) return true;
  if (!gate || !existsSync(gate)) return false;
  const named = readFileSync(gate, "utf8").split(/\s+/).filter(Boolean);
  return !named.length || named.includes(id);
};
/** The folders a session was opened with besides its own (ACP's `additionalDirectories`). @param {any} params */
const dirsOf = (params) => (Array.isArray(params?.additionalDirectories) ? params.additionalDirectories.filter((d) => typeof d === "string") : []);
/** The plugin folders a session was opened with, as Grok Build takes them (`_meta.pluginDirs`). @param {any} params */
const pluginsOf = (params) => (Array.isArray(params?._meta?.pluginDirs) ? params._meta.pluginDirs.filter((d) => typeof d === "string") : []);
/** The last value its command line gives `opt`, as `--opt value` or `--opt=value`. @param {string} opt */
const argOf = (opt) => {
  let v = null;
  const a = process.argv;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === opt && a[i + 1]) v = a[++i];
    else if (a[i].startsWith(`${opt}=`)) v = a[i].slice(opt.length + 1);
  }
  return v;
};
/**
 * The skills agy 1.5.15 reads by itself for a session (scripts/parity-probe.mjs `budget`): in its workspace's and each
 * added folder's `.agents/skills` and `.agent/skills`, and in its own folder (`--gemini-dir`, else ~/.gemini) its
 * `config/skills` and `skills`, and its app-data folder's (`--app-data-dir`) `skills` and `builtin/skills` — each
 * folder there that holds a SKILL.md with front matter, named by it, else by its folder — as its prompt lists each: its
 * name, its path and its description. The parity harness weighs them in its budget, beside its tools.
 * @param {any} params
 */
const agySkillsOf = (params) => {
  const gemini = argOf("--gemini-dir") || join(homedir(), ".gemini");
  const app = argOf("--app-data-dir");
  const folders = [params?.cwd, ...dirsOf(params)].filter((d) => typeof d === "string" && d).flatMap((d) => [join(d, ".agents", "skills"), join(d, ".agent", "skills")]);
  folders.push(join(gemini, "config", "skills"), join(gemini, "skills"), ...(app ? [join(gemini, app, "skills"), join(gemini, app, "builtin", "skills")] : []));
  const out = [];
  for (const folder of [...new Set(folders)]) {
    let entries = [];
    try {
      entries = readdirSync(folder).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(folder, entry, "SKILL.md");
      let text = "";
      try {
        text = readFileSync(path, "utf8");
      } catch {
        continue;
      }
      const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
      if (front == null) continue;
      const field = (k) => (new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(front)?.[1] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
      out.push({ name: field("name") || entry, path, description: field("description") });
    }
  }
  return out;
};
// FAKE_ACP_AGY_HOOKS (with FAKE_ACP_AGY_STEER): agy 1.5.15's hooks before its tool calls, as probed offline
// (scripts/parity-probe.mjs `agyHooks`): the PreToolUse hooks of each folder's `.agents/hooks.json` — its workspace's
// and those its session was opened with — run as commands through the system's shell (`cmd /s /c` on Windows), in that
// `.agents` folder, each handed the call as JSON (`toolCall`: `id`, `name`, `args`) and read from its output: `allow`
// runs it; `deny` refuses it with its reason, and so does an answer with no decision, or a hook that fails, its model
// reading why as the call's result, its turn going on. Its hooks before each model call and as its turn would end too,
// as probed offline (`agyTurnHooks`): `agyBeforeModel`, `agyAtStop`. Without it, the fake runs no hooks, as a session
// that was given none: its file tools run asking nobody, its commands asked about. A request it has no method for (as
// Filament's `_filament/read_up`) is answered at once, as agy answers one, after all it wrote before.
const agyHooks = !!process.env.FAKE_ACP_AGY_HOOKS;
// FAKE_ACP_AGY_SHARED_HOOKS (with FAKE_ACP_AGY_HOOKS): agy 1.5.22's, as probed offline (scripts/parity-probe.mjs
// `agySessions`, `hooks.sessionsShareHooks`): before a call of any of its sessions, the hooks of every folder an open in
// the process was given run, those of each open of the one session among them, each hook handed the calling session's
// id.
const agySharedHooks = !!process.env.FAKE_ACP_AGY_SHARED_HOOKS;
/** Every folder an open in the process was given (`agySharedHooks`), in the order they came. @type {Set<string>} */
const agyFolders = new Set();
/**
 * The folder a conversation's artifacts are kept in, as agy's hook names it (`artifactDirectoryPath`: its app-data's
 * brain/<conversation>), under FAKE_ACP_AGY_BRAIN, else its own temp folder's. @param {string} sessionId
 */
const agyBrainOf = (sessionId) => join(process.env.FAKE_ACP_AGY_BRAIN || join(tmpdir(), "fake-agy-brain"), sessionId);
/**
 * The hooks of `event` in the `.agents/hooks.json` of agy's folders — its workspace's and those its session was opened
 * with, or every open's of the process (`agySharedHooks`) —, in order, each read again as it comes, as agy 1.5.15
 * reads them (the probe's `hooks.rereadAfterOpen`): a call's in the groups whose matcher takes the tool's `name`
 * (PreToolUse), the others' a list of their own.
 * @param {any} s  the session @param {string} event @param {string} [name]
 * @returns {{ label: string, at: string, hook: { command: string, timeout?: number } }[]}
 */
const agyHooksFor = (s, event, name = "") => {
  const out = [];
  for (const dir of agySharedHooks ? agyFolders : [s.cwd, ...(s.dirs || [])]) {
    const at = join(dir, ".agents");
    let file = null;
    try {
      file = JSON.parse(readFileSync(join(at, "hooks.json"), "utf8"));
    } catch {
      continue;
    }
    for (const [group, events] of Object.entries(file || {})) {
      const listed = Array.isArray(events?.[event]) ? events[event] : [];
      if (event !== "PreToolUse") {
        for (const [i, h] of listed.entries()) if (h?.type === "command" && h.command) out.push({ label: `jsonhook__${group}_${event}_${i}`, at, hook: h });
        continue;
      }
      for (const [i, entry] of listed.entries()) {
        if (entry?.matcher && entry.matcher !== "*" && !new RegExp(`^(?:${entry.matcher})$`).test(name)) continue;
        for (const [j, h] of (entry?.hooks || []).entries()) if (h?.type === "command" && h.command) out.push({ label: `jsonhook__${group}_${event}_${i}_${j}`, at, hook: h });
      }
    }
  }
  return out;
};
/**
 * One of agy's hooks run as a command through the system's shell, in its `.agents` folder, handed `payload` as JSON:
 * what it wrote, and how it ended (-1 where it could not start; killed past its timeout). Its output is its answer.
 * @param {{ at: string, hook: { command: string, timeout?: number } }} h @param {object} payload
 * @returns {Promise<{ code: number | null, out: string, err: string, said: any }>}
 */
const agyHookRun = ({ at, hook }, payload) =>
  new Promise((resolve) => {
    const child = spawn(hook.command, { cwd: at, shell: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), (Number(hook.timeout) || 30) * 1000);
    const said = () => {
      try {
        return JSON.parse(out);
      } catch {
        return null;
      }
    };
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ code: -1, out, err: e.message, said: null }));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, err, said: said() });
    });
    child.stdin.end(JSON.stringify(payload));
  });
/**
 * What each of agy's hooks is handed of its conversation, beside its event's own: the session's, or that of its own
 * sub-agent's (`~agysub`), which names the session that launched it as its root, as agy 1.5.22's do (the probe's
 * `hooks.rootConversationId`). @param {string} sessionId  its conversation @param {any} s  the session
 * @param {string} [root]  the session, for a sub-agent's
 */
const agyHookBase = (sessionId, s, root = sessionId) => ({ artifactDirectoryPath: agyBrainOf(sessionId), conversationId: sessionId, cwd: s.cwd, lastUserInput: s.agyLastInput ?? "", rootConversationId: root, workspacePaths: [s.cwd, ...(s.dirs || [])] });
/**
 * What agy's hooks before a call say of it: null where it runs, else the words its model reads of it.
 * @param {string} sessionId  its conversation @param {any} s  the session @param {string} name @param {any} args
 * @param {string} id  its id as its hook names it @param {string} [root]  the session, for a call of its sub-agent's
 * @returns {Promise<string | null>}
 */
async function agyHookRefusal(sessionId, s, name, args, id, root = sessionId) {
  const payload = { ...agyHookBase(sessionId, s, root), hookEventName: "PreToolUse", stepIdx: 1, toolCall: { args, id, name } };
  for (const h of agyHooksFor(s, "PreToolUse", name)) {
    const ran = await agyHookRun(h, payload);
    seen("agy hook", sessionId, { event: "PreToolUse", tool: name, id, code: ran.code, out: ran.out.trim() });
    if (ran.code !== 0) return `JSON hook "${h.label}" failed: command failed: exit status ${ran.code}, stderr: ${ran.err}`;
    if (ran.said?.decision !== "allow") return `tool call denied by pre-tool hook: ${ran.said?.decision === "deny" ? String(ran.said.reason ?? "") : ""}`;
  }
  return null;
}
/**
 * agy's hooks before one of its model calls (FAKE_ACP_AGY_HOOKS), as probed offline (scripts/parity-probe.mjs
 * `agyTurnHooks`): each handed the call's number in its turn (`invocationNum`: 0 for a prompt's first, then one more
 * after each step of calls), after the calls before it ended; the system messages an answer injects (`injectSteps`, a
 * `systemMessage` each) its model reads after the results of those calls — FAKE_ACP_SEEN keeps each (`hook`, event
 * PreInvocation) — and keeps for the rest of its session. A hook that fails, or answers nothing, injects nothing.
 * → the words its model read.
 * @param {string} sessionId @param {any} s
 * @returns {Promise<string[]>}
 */
async function agyBeforeModel(sessionId, s) {
  if (!agyHooks) return [];
  const payload = { ...agyHookBase(sessionId, s), hookEventName: "PreInvocation", invocationNum: s.agyInvocation++, initialNumSteps: s.prompts.length };
  const read = [];
  for (const h of agyHooksFor(s, "PreInvocation")) {
    const ran = await agyHookRun(h, payload);
    seen("agy hook", sessionId, { event: "PreInvocation", code: ran.code, out: ran.out.trim() });
    const steps = ran.code === 0 && Array.isArray(ran.said?.injectSteps) ? ran.said.injectSteps : [];
    for (const words of steps.map((x) => x?.systemMessage?.systemMessage).filter((t) => typeof t === "string" && t)) {
      seen("hook", sessionId, { event: "PreInvocation", text: words });
      read.push(words);
    }
  }
  (s.agyInjected ||= []).push(...read);
  return read;
}
/**
 * agy's hooks as its turn would end (FAKE_ACP_AGY_HOOKS), after its last words, as probed offline: `continue` with a
 * reason keeps the turn going, its model reading the reason (FAKE_ACP_SEEN `hook`, event Stop), its words on it said
 * back (`stop:<reason>`) before its hooks are asked again (`executionNum` one more); at most five times, a guard on the
 * fake alone. Not once the turn no longer `going()` (another prompt took it over, a cancel ended it). → once its hooks
 * let the turn end.
 * @param {string} sessionId @param {any} s @param {() => boolean} [going]
 */
async function agyAtStop(sessionId, s, going = () => true) {
  if (!agyHooks) return;
  for (let n = 0; n < 5; n++) {
    const payload = { ...agyHookBase(sessionId, s), hookEventName: "Stop", continuationActive: false, error: "", executionNum: n, fullyIdle: true, terminationReason: "NO_TOOL_CALL" };
    let reason = "";
    for (const h of agyHooksFor(s, "Stop")) {
      const ran = await agyHookRun(h, payload);
      seen("agy hook", sessionId, { event: "Stop", code: ran.code, out: ran.out.trim() });
      if (ran.code === 0 && ran.said?.decision === "continue" && typeof ran.said.reason === "string" && ran.said.reason) reason = ran.said.reason;
    }
    if (!reason || !going()) return;
    seen("hook", sessionId, { event: "Stop", text: reason });
    // The model call that reads the reason has its hook before it, as each has (the probe's `hooks.preAfterStopContinue`).
    await agyBeforeModel(sessionId, s);
    agySays(sessionId, `stop:${reason} `);
  }
}
/**
 * agy's model calls a tool of an MCP server's (`~agymcp`), as agy 1.5 calls one: named `mcp_<server>_<tool>`, its
 * hooks before the call first (FAKE_ACP_AGY_HOOKS), then its ask. Allowed, it says it ran (no server is called), its
 * hook before the model call that reads the result running; refused at its hook, its model reads why and says so;
 * refused at its ask, it says so and its turn ends there, no hook of a model call or of its turn's end running, as
 * `~agyrun`'s (the probe's `hooks.stopAfterAskRefused`). → whether its turn goes on to end of its own.
 * @param {string} sessionId @param {any} s @param {string} serverTool
 * @returns {Promise<boolean>}
 */
async function agyMcpCall(sessionId, s, serverTool) {
  const name = `mcp_${serverTool}`;
  const args = { text: "hi", toolSummary: "Echo the words" };
  const tc = { toolCallId: `call_agymcp${(s.agyMcps = (s.agyMcps || 0) + 1)}`, name, args, status: "pending", kind: "other", title: `Run ${name}`, rawInput: args };
  notify(sessionId, { sessionUpdate: "tool_call", ...tc });
  const hookSaid = agyHooks ? await agyHookRefusal(sessionId, s, name, args, tc.toolCallId) : null;
  if (hookSaid) {
    notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: hookSaid } }] });
    seen("hook", sessionId, { event: "PreToolUse", text: hookSaid, tool: name });
    await agyBeforeModel(sessionId, s);
    agySays(sessionId, `agymcp: refused at its hook: ${hookSaid}`);
    return true;
  }
  const r = await askClient("session/request_permission", { sessionId, toolCall: tc, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
  const ran = r?.outcome?.optionId === "allow";
  notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: ran ? "completed" : "failed" });
  if (ran) await agyBeforeModel(sessionId, s);
  agySays(sessionId, ran ? `agymcp: ran ${name}` : `agymcp: refused at its ask: ${JSON.stringify(r?._meta ?? r?.__error ?? r?.outcome ?? null)}`);
  return ran;
}
/**
 * An agy prompt's turn as it ends of its own (FAKE_ACP_AGY_HOOKS): its hooks at Stop first (`agyAtStop`), while which
 * it still runs (`agyAt`) — a prompt sent meanwhile takes the turn over, answering this one at once, as agy 1.5.15
 * answers it, and goes on once those hooks let the turn end (`agyStopping`; the probe's `hooks.lateAtStop`); a cancel
 * answers it cancelled —, then its answer, where nothing answered it meanwhile.
 * @param {any} m  the prompt @param {any} result @param {any} [out]
 */
async function agyEnds(m, result, out) {
  const s = sessions.get(m.params?.sessionId);
  if (!s) return write({ jsonrpc: "2.0", id: m.id, result }, out);
  s.agyAt = m.id;
  let stopped = () => {};
  s.agyStopping = new Promise((r) => (stopped = r));
  await agyAtStop(m.params.sessionId, s, () => s.agyAt === m.id);
  s.agyStopping = null;
  stopped();
  if (s.agyAt !== m.id) return;
  s.agyAt = null;
  write({ jsonrpc: "2.0", id: m.id, result }, out);
}
// FAKE_ACP_FORK_HOOKS_LOST: a fork's hooks reach nobody — always where it is "1", else while the file it names is there.
const lostHook = (s) => {
  const lost = process.env.FAKE_ACP_FORK_HOOKS_LOST;
  return !!lost && !!s.forkOf && (lost === "1" || existsSync(lost));
};
// Whether Claude settings turn every hook off (`disableAllHooks`), as Claude Code reads them — the session folder's own,
// and its account folder's where a test names one (CLAUDE_CONFIG_DIR: never the person's own ~/.claude): then it runs
// none of the hooks its session's settings give.
const hooksOff = (s) => [join(s.cwd || ".", ".claude", "settings.local.json"), join(s.cwd || ".", ".claude", "settings.json"), ...(process.env.CLAUDE_CONFIG_DIR ? [join(process.env.CLAUDE_CONFIG_DIR, "settings.json")] : [])].some((f) => { try { return JSON.parse(readFileSync(f, "utf8"))?.disableAllHooks === true; } catch { return false; } });
// FAKE_ACP_PRE_HOOK: a call of Claude's (`~perm…`) goes first to the hook before it its session's settings give
// (`settings.hooks.PreToolUse`), its payload as Claude Code 2.1.300 posts it (k2). → its decision where it gives one —
// allow, or deny with the reason the model reads — else null: the call goes on to its ask. FAKE_ACP_CALLS records each
// answer (`hook`), and FAKE_ACP_SEEN a deny's words, as what reached the model. `hangUpMs`: the hook is hung up
// unanswered after so long, as Claude's HTTP client may give up on a long one — an error it goes on past, to its ask.
const preToolHook = async (s, sessionId, tc, { hangUpMs = 0 } = {}) => {
  const url = hooksOff(s) ? null : s.hooks?.PreToolUse?.[0]?.hooks?.[0]?.url;
  if (!url) return null;
  if (lostHook(s)) {
    call("hook", sessionId, { event: "PreToolUse", error: "reached nobody", tool: tc.name });
    return null;
  }
  try {
    const r = await postJson(url, JSON.stringify({ session_id: sessionId, hook_event_name: "PreToolUse", cwd: s.cwd, permission_mode: s.mode || "default", tool_name: tc.name, tool_input: tc.rawInput, tool_use_id: tc.toolCallId }), hangUpMs ? AbortSignal.timeout(hangUpMs) : undefined);
    call("hook", sessionId, { event: "PreToolUse", status: r.status, answer: r.text, tool: tc.name, mode: s.mode ?? null });
    const out = JSON.parse(r.text || "{}")?.hookSpecificOutput;
    const decision = out?.permissionDecision;
    if (decision !== "allow" && decision !== "deny") return null;
    const reason = String(out.permissionDecisionReason || "");
    if (decision === "deny") seen("hook", sessionId, { event: "PreToolUse", text: reason, tool: tc.name });
    return { decision, reason };
  } catch (e) {
    call("hook", sessionId, { event: "PreToolUse", error: String(e?.message || e) });
    return null;
  }
};
// The hook its session's settings give after a call (`settings.hooks.PostToolUse`) or as its turn would end (`Stop`),
// its payload as Claude Code posts it (k3) — wherever they are given, as Claude Code runs every hook it is given.
// FAKE_ACP_CALLS records each answer (`hook`); FAKE_ACP_SEEN what of it reached the model: a PostToolUse answer's
// `additionalContext`, a Stop's `reason` where it blocks. → the answer, parsed; null where none is given or it failed.
const afterHook = async (s, sessionId, event, payload) => {
  const url = hooksOff(s) ? null : s.hooks?.[event]?.[0]?.hooks?.[0]?.url;
  if (!url) return null;
  if (lostHook(s)) {
    call("hook", sessionId, { event, error: "reached nobody" });
    return null;
  }
  try {
    const r = await postJson(url, JSON.stringify({ session_id: sessionId, hook_event_name: event, cwd: s.cwd, permission_mode: s.mode || "default", ...payload }));
    call("hook", sessionId, { event, status: r.status, answer: r.text });
    const answer = JSON.parse(r.text || "{}");
    const text = event === "Stop" ? (answer?.decision === "block" ? String(answer.reason || "") : "") : String(answer?.hookSpecificOutput?.additionalContext || "");
    if (text) seen("hook", sessionId, { event, text });
    return answer;
  } catch (e) {
    call("hook", sessionId, { event, error: String(e?.message || e) });
    return null;
  }
};
// As its turn would end: its Stop hook, and while that blocks, the reason its model read and a reply to it before the
// hook is asked again (`stop_hook_active`), as Claude Code goes on; at most five times, as a guard on the fake alone.
const stopHook = async (s, sessionId, onBlock) => {
  for (let i = 0; i < 5; i++) {
    const answer = await afterHook(s, sessionId, "Stop", { stop_hook_active: i > 0, last_assistant_message: "done" });
    if (answer?.decision !== "block") return;
    onBlock(String(answer.reason || ""));
  }
};
// FAKE_ACP_COMPACT_HOOK: before Claude compacts its own context (`~compact`, `/compact`), the hook its session's settings
// give (`settings.hooks.PreCompact`), its payload as Claude Code posts it; its summary is then asked with the answer's
// body, whole, after the words its `/compact` was given — as Claude Code takes an HTTP hook's answer to PreCompact
// (`newCustomInstructions`, read from claude-agent-sdk 0.3.300): a body that is no JSON object is a failed hook, a
// decision to block is no words. FAKE_ACP_CALLS records the answer (`hook`), FAKE_ACP_SEEN the words as what reached
// the model. → the words, "" for none.
const preCompactHook = async (s, sessionId, trigger, told = "") => {
  const url = process.env.FAKE_ACP_COMPACT_HOOK && !hooksOff(s) ? s.hooks?.PreCompact?.[0]?.hooks?.[0]?.url : null;
  if (!url) return "";
  try {
    const r = await postJson(url, JSON.stringify({ session_id: sessionId, hook_event_name: "PreCompact", cwd: s.cwd, trigger, custom_instructions: told || null }));
    call("hook", sessionId, { event: "PreCompact", status: r.status, answer: r.text });
    const body = String(r.text || "").trim();
    if (r.status < 200 || r.status > 299 || !body.startsWith("{") || JSON.parse(body)?.decision === "block") return "";
    seen("hook", sessionId, { event: "PreCompact", text: body });
    return body;
  } catch (e) {
    call("hook", sessionId, { event: "PreCompact", error: String(e?.message || e) });
    return "";
  }
};
/** Whether a Claude turn of these words runs its Stop hook as it ends: `~stophook`, or every one under FAKE_ACP_STOP_HOOK. @param {string} text */
const stopsHooked = (text) => !!process.env.FAKE_ACP_CLAUDE && (/~stophook\b/i.test(text) || !!process.env.FAKE_ACP_STOP_HOOK);
// `--version` (FAKE_ACP_GROK): as Grok Build's program prints it (read on 1.0.96 and 2.0.15), its unified build's under
// FAKE_ACP_GROK=2, and nothing else: no start of an agent, so none of what one logs.
if (grokCalls && process.argv[2] === "--version") {
  writeFileSync(1, grok2 ? "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]\n" : "grok 1.0.96 (d7d7ffad0170)\n");
  process.exit(0);
}
if (process.env.FAKE_ACP_ARGV) appendFileSync(process.env.FAKE_ACP_ARGV, JSON.stringify(process.argv.slice(2)) + "\n");
// `FAKE_ACP_ENVLOG`: the variables `FAKE_ACP_ENVNAMES` names (commas between), as this process sees them, a line a start.
if (process.env.FAKE_ACP_ENVLOG) appendFileSync(process.env.FAKE_ACP_ENVLOG, JSON.stringify(Object.fromEntries(String(process.env.FAKE_ACP_ENVNAMES || "").split(",").filter(Boolean).map((n) => [n, process.env[n] ?? null]))) + "\n");
if (keyVar) call("start", null, { keyed: !!process.env[keyVar] });
if (process.env.FAKE_ACP_HEADERS) appendFileSync(process.env.FAKE_ACP_HEADERS, JSON.stringify(process.env.ANTHROPIC_CUSTOM_HEADERS ?? null) + "\n");
// `--list-models`: the list as Cursor's CLI prints it, coloured, its own state marked, and nothing else (AF2).
if (process.argv.includes("--list-models"))
  process.stdout.write("Available models\r\n\r\n\x1b[1mfake-a - Fake A (current)\x1b[0m\r\nfake-b - Fake B\r\n\r\nTip: use --model <id> to switch.\r\n", () => process.exit(0));
// `usage --json` (FAKE_ACP_AGY): agy's own report of its plan's quota, as agy 1.5.22 prints it (read live on 12-03):
// FAKE_ACP_AGY_USAGE, a file, holds what it prints, exiting 0; where it holds `signed-out`, it says nobody is signed in
// on its errors and exits 1. Without it, it is an agy with no such command.
if (agy && process.argv[2] === "usage") {
  const kept = process.env.FAKE_ACP_AGY_USAGE ? readFileSync(process.env.FAKE_ACP_AGY_USAGE, "utf8") : null;
  if (kept === null) process.stderr.write('Error: unknown command "usage" for "agy"\nRun \'agy --help\' for usage.\n', () => process.exit(1));
  else if (kept.trim() === "signed-out") process.stderr.write("Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.\n", () => process.exit(1));
  else process.stdout.write(kept, () => process.exit(0));
  await new Promise(() => {});
}
// `whoami --format json` (FAKE_ACP_GROK=2): Grok Build 2.0's word on its sign-in, in the shape of Cursor's `agent status
// --format json` (read live on 2.0.15): a Cursor account's, or nobody's where FAKE_ACP_GROK_WHO, a file, holds
// `signed-out`; another person's where it holds their email.
if (grok2 && process.argv[2] === "whoami") {
  const who = process.env.FAKE_ACP_GROK_WHO ? readFileSync(process.env.FAKE_ACP_GROK_WHO, "utf8").trim() : "";
  const out = who === "signed-out" ? { isAuthenticated: false } : { isAuthenticated: true, userInfo: who ? { email: who, firstName: "Other", lastName: "Person" } : { email: "someone@example.com", firstName: "Some", lastName: "One" } };
  process.stdout.write(JSON.stringify(out, null, 2) + "\n", () => process.exit(0));
  await new Promise(() => {});
}
// `usage --json` (FAKE_ACP_GROK=2): Grok Build 2.0's own report of its plan's usage, as 2.0.15 prints it (read live on
// 12-10): FAKE_ACP_GROK_USAGE, a file, holds what it prints, exiting 0; where it holds `signed-out`, it says nobody is
// signed in on its errors and exits 1, as its docs and 2.0.15 say; `team`, a deployment's words that meter its own turns,
// exiting 0; `old`, a background service too old to report, exiting 1. Its argv lands in FAKE_ACP_ARGV above.
if (grok2 && process.argv[2] === "usage") {
  const kept = process.env.FAKE_ACP_GROK_USAGE ? readFileSync(process.env.FAKE_ACP_GROK_USAGE, "utf8") : "signed-out";
  if (kept.trim() === "signed-out") process.stderr.write("Error: Not signed in. To authenticate without a browser, run:\n  grok login --device-code\n\nAlternatively, run `grok login` on a machine with a browser.\n", () => process.exit(1));
  else if (kept.trim() === "team") process.stdout.write("Usage limits are managed by your team.\n", () => process.exit(0));
  else if (kept.trim() === "old") process.stderr.write("Error: Grok's background service can't report usage yet\n", () => process.exit(1));
  else process.stdout.write(kept, () => process.exit(0));
  await new Promise(() => {});
}
let paramPicker = false;
const paramOpts = (s) => {
  const model = s?.config?.model || "grok-4.6"; const c = s?.config || {};
  const opts = [{ id: "mode", type: "select", currentValue: "agent", options: [{ value: "agent" }, { value: "plan" }] }, { id: "model", type: "select", currentValue: model, options: [{ value: "grok-4.6", name: "Grok 4.6" }, { value: "composer-2.5", name: "Composer 2.5" }, { value: "claude-opus-4-8", name: "Claude Opus 4.8" }] }];
  if (model !== "composer-2.5") opts.push({ id: "effort", category: "thought_level", type: "select", currentValue: c.effort || "high", options: [{ value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }] });
  if (model === "claude-opus-4-8") opts.push({ id: "thinking", category: "thought_level", type: "select", currentValue: c.thinking || "false", options: [{ value: "false", name: "Off" }, { value: "true", name: "On" }] });
  opts.push({ id: "fast", category: "model_config", type: "select", currentValue: c.fast || "true", options: [{ value: "false", name: "Off" }, { value: "true", name: "On" }] });
  return opts;
};
const variantOpts = () => [{ id: "mode", type: "select", currentValue: "agent", options: [{ value: "agent" }] }, { id: "model", type: "select", currentValue: "grok-4.6[effort=high,fast=true]", options: [{ value: "grok-4.6[effort=high,fast=true]" }, { value: "composer-2.5[fast=true]" }] }];
/**
 * A prompt answered (FAKE_ACP_CLAUDE): once its session has none running, the first that waits runs. It holds its
 * place from now: a prompt sent in the moment before its cycle begins waits behind it, as Claude's queue keeps order.
 * @param {any} id
 */
const answered = (id) => {
  for (const [sessionId, s] of sessions) {
    if (!s.open?.delete(id) || s.open.size || !s.waiting?.length) continue;
    const next = s.waiting.shift();
    s.open.add(next.id);
    next.dequeued = true;
    // The cycle that ended said its result, as Claude's does, before the next prompt's echo.
    const result = { type: "result", subtype: "success", is_error: false };
    if (!s.resulted && wantsRaw(s.raw, result)) write({ jsonrpc: "2.0", method: "_claude/sdkMessage", params: { sessionId, message: result } });
    // Its next cycle begins a moment later, as Claude's model call does.
    setTimeout(() => handle(next), 100);
  }
};
/** Lines held to go out together (`together`), or null. @type {string[] | null} */
let held = null;
/** @param {any} o @param {() => void} [out]  called once the line is written to the pipe (not where `together` holds it) */
const write = (o, out) => {
  const line = JSON.stringify(o) + "\n";
  if (held) held.push(line);
  else process.stdout.write(line, out);
  if (o.id != null && !o.method && (o.result !== undefined || o.error !== undefined)) answered(o.id);
};
/**
 * What `say` writes goes out in one write: Filament reads it in one go.
 * @param {() => void} say @param {() => void} [out]  called once the lines are written to the pipe
 */
const together = (say, out) => {
  held = [];
  try {
    say();
  } finally {
    const lines = held.join("");
    held = null;
    process.stdout.write(lines, out);
  }
};
// A picture an image tool saves: a 96×64 PNG, a gradient.
const picture = () => {
  const w = 96, ht = 64, rows = Buffer.alloc((w * 3 + 1) * ht);
  for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) rows.set([200, 40 + x * 2, 60 + y * 3], y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(ht, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
};
const notify = (sessionId, update) => write({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
// A word a test lets come (FAKE_ACP_AUTH_GATE, FAKE_ACP_USAGE_GATE): once its gate, a file, is there; the file is removed
// once the word is written to the pipe, so a test that holds its own thread till then knows the word waits there unread.
const gateOpen = async (gate) => { if (gate) while (!existsSync(gate)) await new Promise((r) => setTimeout(r, 20)); };
const gateTaken = (gate) => () => { if (gate) rmSync(gate, { force: true }); };
// A loaded session's history said again after the load's answer (FAKE_ACP_LATE_REPLAY): back to back, a line each
// REPLAY_STEP_MS, for longer than Filament's quiet wait. Under FAKE_ACP_REPLAY_GATE its first line goes out at once,
// said in FAKE_ACP_CALLS (`replay held`) once written, and the rest once the gate lets them, together.
const REPLAY_STEP_MS = 20;
const lateReplay = (sid) => {
  const told = [{ sessionUpdate: "user_message_chunk", content: { type: "text", text: "REPLAYED the old question" } }, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "REPLAYED an old thought" } }, { sessionUpdate: "tool_call", toolCallId: "old_read", title: "REPLAYED old.md", kind: "read", status: "completed", locations: [] }, ...Array.from({ length: 14 }, (_, i) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `REPLAYED the old answer, ${i + 1}` } }))];
  const gate = process.env.FAKE_ACP_REPLAY_GATE;
  if (!gate) return told.forEach((u, i) => setTimeout(() => notify(sid, u), REPLAY_STEP_MS * (i + 1)));
  setImmediate(async () => {
    write({ jsonrpc: "2.0", method: "session/update", params: { sessionId: sid, update: told[0] } }, () => call("replay held", sid));
    await gateOpen(gate);
    together(() => told.slice(1).forEach((u) => notify(sid, u)), gateTaken(gate));
  });
};
// Who it runs as (`_auth/status_update`), once FAKE_ACP_AUTH_GATE lets it.
const saysWho = async () => {
  const gate = process.env.FAKE_ACP_AUTH_GATE;
  await gateOpen(gate);
  write({ jsonrpc: "2.0", method: "_auth/status_update", params: { authStatus } }, gateTaken(gate));
};
// The agent dies with `code` (`die`): it lets go of its stdin and ends by itself once its words are out, as a process
// with nothing left to do ends. `process.exit` at once in its place can trip libuv's UV_HANDLE_CLOSING assertion on
// Windows as Node tears down with work still in flight — a call just answered — and the agent then exits 0xC0000409,
// not with its code (nodejs/node#56645, seen under load). What still ticks stops (`dying`); a test's timer that would
// hold it longer — a word due in a minute, another session's slow step — is cut short by an exit DIE_GRACE_MS on, its
// last work long done by then.
const DIE_GRACE_MS = 250;
let dying = false;
const die = (code) => { dying = true; process.exitCode = code; process.stdin.destroy(); setTimeout(() => process.exit(code), DIE_GRACE_MS).unref(); };
// A session's commands, published a few ms after its open's answer — a new session's, a loaded or resumed one's —
// as Claude's adapter does (its `sendAvailableCommandsUpdate` after all three); none under FAKE_ACP_NO_COMMANDS. FAKE_ACP_COMMANDS_MS: how long after, by the session's turn among this agent's (`5,60000`: the
// first after 5 ms, the rest after a minute; the last one stands for those after it), `early` for ahead of the open's
// answer. FAKE_ACP_COMMANDS_GATE: once that file exists instead. Then they're out (`commandsOut`), and a prompt waiting
// for them goes on (`onCommandsOut`).
const sayCommands = (id) => notify(id, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "review", description: "Review the diff" }, { name: "commit", description: "Commit" }, ...(process.env.FAKE_ACP_OWN_COMPACT ? [{ name: "compact", description: "Clear conversation history but keep a summary in context. Optional: /compact [instructions for summarization]" }] : []), ...(process.env.FAKE_ACP_SESSION_COMMANDS ? [{ name: `for-${id}`, description: "this session's own" }] : [])] });
let sessionsOpened = 0;
const whenCommands = (id, say) => { const out = () => { if (!process.env.FAKE_ACP_NO_COMMANDS) say(); const s = sessions.get(id); if (s) { s.commandsOut = true; s.onCommandsOut?.(); } }; const gate = process.env.FAKE_ACP_COMMANDS_GATE; if (gate) { const look = () => (existsSync(gate) ? out() : setTimeout(look, 20)); return void look(); } const all = String(process.env.FAKE_ACP_COMMANDS_MS || "5").split(","); const when = all[Math.min(sessionsOpened++, all.length - 1)].trim(); if (when === "early") out(); else setTimeout(out, Number(when)).unref(); };
// Words a test lets come after a turn: at once, or — under FAKE_ACP_WAKE_GATE, a folder — once a file named for the
// session is there.
const opened = (sessionId, fn) => { const gate = process.env.FAKE_ACP_WAKE_GATE; const go = () => (gate && !existsSync(join(gate, sessionId)) ? setTimeout(go, 20) : fn()); go(); };
// FAKE_ACP_TICK_DIR: the agent's next step, when the test says so — a file `tick` there is a call it makes and ends at
// once, with no message of its own (so no card): words that wait in Filament for the agent's next call go then
// (HarnessV4_Tasks C34). A turn ticks while `alive()`.
let ticked = 0;
// `around`, where a turn gives it: what goes with each tick as Claude's own call — its model's message that names it
// (`named`), ahead of it, and the hook after it (`after`), which runs before the call's end, as Claude Code runs it —,
// and whether its model may call now (`ready`): not while its answer to words it took is still to come. Antigravity's
// tick is a call of Filament's tools (`~agycall`): how it is announced (`shape`), and the call made before its end
// (`after`); what follows its end before its model's next call (`ended`: agy's hook before that call).
const tickWhile = (sessionId, alive, around = null) => {
  const tickDir = process.env.FAKE_ACP_TICK_DIR;
  if (!tickDir) return;
  let busy = false;
  const ticker = setInterval(async () => {
    if (dying || !alive()) return clearInterval(ticker);
    const f = join(tickDir, "tick");
    if (busy || !existsSync(f) || around?.ready?.() === false) return;
    rmSync(f, { force: true });
    busy = true;
    const id = `tick_${++ticked}`;
    around?.named?.(id);
    notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, ...(around?.shape || { title: "tick", kind: "think" }), status: "in_progress" });
    if (around?.after) await around.after(id);
    notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
    if (around?.ended) await around.ended(id);
    busy = false;
  }, 20);
};
let reqId = 1000; const pendingPerm = new Map(); let clientCaps = {};
// Ask the client for something (permission, file, terminal) and wait for its answer.
const askClient = (method, params) => new Promise((resolve) => { const id = ++reqId; pendingPerm.set(id, (r) => { if (method === "session/request_permission") seen("permission", params?.sessionId, { title: params?.toolCall?.title ?? null, outcome: r?.outcome ?? null, meta: r?._meta ?? null }); resolve(r); }); write({ jsonrpc: "2.0", id, method, params }); });
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { buf += d; let nl; while ((nl = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (line) handle(JSON.parse(line)); } });
async function handle(m) {
  if (m.id != null && (m.result !== undefined || m.error !== undefined) && !m.method) { const r = pendingPerm.get(m.id); if (r) { pendingPerm.delete(m.id); r(m.error ? { __error: m.error } : m.result); } return; }
  // A prompt of agy's whose turn ends of its own runs its hooks at Stop first (`agyEnds`).
  const reply = (result, out) => (m.method === "session/prompt" && result?.stopReason === "end_turn" && agyHooks ? agyEnds(m, result, out) : write({ jsonrpc: "2.0", id: m.id, result }, out));
  /** A session's opening answer, kept on it as what it offers: a fork of it answers with the same, as Claude's adapter (0.93.0) answers its fork. */
  const offered = (/** @type {any} */ result) => { const su = sessions.get(result.sessionId); if (su) su.offer = { modes: result.modes, configOptions: result.configOptions, models: result.models }; return reply(result); };
  if (/^session\/(new|load|resume)$/.test(String(m.method))) for (const d of [m.params?.cwd, ...(m.params?.additionalDirectories || [])]) if (typeof d === "string" && d) agyFolders.add(d);
  if (m.method === "initialize" && process.env.FAKE_ACP_INIT_GATE) while (!existsSync(process.env.FAKE_ACP_INIT_GATE)) await new Promise((r) => setTimeout(r, 20));
  if (m.method === "initialize") { paramPicker = !!m.params?.clientCapabilities?._meta?.parameterizedModelPicker; clientCaps = m.params?.clientCapabilities || {}; reply({ protocolVersion: 1, agentCapabilities: { loadSession: !process.env.FAKE_ACP_NO_LOAD, promptCapabilities: { image: true, embeddedContext: !!process.env.FAKE_ACP_EMBED }, ...(process.env.FAKE_ACP_MCP_CAPS ? { mcpCapabilities: { http: process.env.FAKE_ACP_MCP_CAPS === "http", sse: false } } : {}), ...(process.env.FAKE_ACP_SESSION_CAPS ? { sessionCapabilities: Object.fromEntries(process.env.FAKE_ACP_SESSION_CAPS.split(",").map((c) => [c, {}])) } : {}), ...(process.env.FAKE_ACP_QODER_QUEUE ? { _meta: { qoder: { promptQueueing: true } } } : {}), ...(process.env.FAKE_ACP_AGY_PROMPT || agy ? { _meta: { antigravity: { tier: true, systemPrompt: { append: true } } } } : {}), ...(process.env.FAKE_ACP_CLAUDE || authStatus ? { _meta: { ...(process.env.FAKE_ACP_CLAUDE ? { claudeCode: { promptQueueing: true } } : {}), ...(authStatus ? { authStatus: {} } : {}) } } : {}), ...(homeLogin || agy ? { auth: { logout: {} } } : {}) }, authMethods: ownWays ? ownWays.filter((w) => !w?._meta?.["terminal-auth"] || clientCaps._meta?.["terminal-auth"] === true) : agy ? AGY_WAYS : homeLogin ? (clientCaps.auth?.terminal ? TERMINAL_WAYS : []) : [{ id: "fake_login", name: "Fake" }], ...(grokCalls ? {} : { agentInfo: agySteers ? { name: "Antigravity ACP Server", version: process.env.FAKE_ACP_AGY_VERSION || "1.5.15" } : process.env.FAKE_ACP_CLAUDE_VERSION ? { name: "@agentclientprotocol/claude-agent-acp", version: process.env.FAKE_ACP_CLAUDE_VERSION } : { name: "fake-acp", version: "1.0" } }), ...(process.env.FAKE_ACP_STEERING ? { _meta: { steering: { supported: true } } } : {}) }); if (authStatus) setTimeout(() => saysWho(), Number(process.env.FAKE_ACP_AUTH_DELAY_MS || 5)); if (process.env.FAKE_ACP_INIT_EXIT_MS) setTimeout(() => process.stderr.write("fake agent: gone at its start.\n", () => die(3)), Number(process.env.FAKE_ACP_INIT_EXIT_MS)); return; }
  if (m.method === "authenticate") {
    call("authenticate", null, { methodId: m.params?.methodId ?? null });
    if (process.env.FAKE_ACP_AUTHENTICATE === "wait") return;
    if (process.env.FAKE_ACP_AUTHENTICATE === "fail") return write({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "the fake's sign-in page was closed" } });
    if (process.env.FAKE_ACP_AUTHENTICATE_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_AUTHENTICATE_MS)));
    if (process.env.FAKE_ACP_SIGNED_IN) writeFileSync(process.env.FAKE_ACP_SIGNED_IN, "signed in");
    return reply({});
  }
  if (m.method === "session/new" && signedOutHere()) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Authentication required" } });
  if (m.method === "logout" && agy) { call("logout", null); if (process.env.FAKE_ACP_SIGNED_IN) rmSync(process.env.FAKE_ACP_SIGNED_IN, { force: true }); return reply({}); }
  if (m.method === "logout" && homeLogin) { rmSync(homeLogin, { force: true }); reply({}); return write({ jsonrpc: "2.0", method: "_auth/status_update", params: { authStatus: AUTH.none } }); }
  if (m.method === "session/new" && process.env.FAKE_ACP_NEW_CRASH) return process.stderr.write("[session/create] fake: the session store is locked\n", () => die(1));
  if (m.method === "session/new" && homeLogin && homeAuth().kind === "none") return write({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Authentication required" } });
  if (m.method === "session/new") { const id = `sess_${Math.random().toString(36).slice(2, 10)}`; sessions.set(id, { cwd: m.params.cwd, prompts: [], mcp: (m.params.mcpServers || []).length, given: m.params.mcpServers || [], mcpUrl: ownUrl(m.params) || null, mcpStdio: ownStdio(m.params), disableBuiltIn: !!m.params._meta?.disableBuiltInTools, raw: m.params._meta?.claudeCode?.emitRawSDKMessages ?? false, persist: m.params._meta?.claudeCode?.options?.persistSession ?? null, hooks: hooksOf(m.params), dirs: dirsOf(m.params), plugins: pluginsOf(m.params) }); call("session/new", id, given(m.params));
    if (process.env.FAKE_ACP_SLOW_NEW_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_SLOW_NEW_MS)));
    await connectMcp(sessions.get(id)); seen("open", id, openedWith(m.params, sessions.get(id))); if (process.env.FAKE_ACP_SERVED) seen("served", id, { servers: await servedOf(m.params, sessions.get(id)), ...(agySteers ? { skills: agySkillsOf(m.params) } : {}) }); whenCommands(id, () => sayCommands(id)); if (agy) return offered(agySession(id, sessions.get(id))); if (process.env.FAKE_ACP_PARAMS) return offered({ sessionId: id, modes: { currentModeId: "agent", availableModes: [{ id: "agent" }, { id: "plan" }] }, configOptions: paramPicker ? paramOpts(sessions.get(id)) : variantOpts() }); if (process.env.FAKE_ACP_CONFIG) return offered({ sessionId: id, modes: { currentModeId: "default", availableModes: [{ id: "default" }, { id: "plan" }, { id: "bypassPermissions" }] }, configOptions: [{ id: "model", type: "select", currentValue: "default", options: [{ value: "default", name: "Default (recommended)", description: "Opus (1M context)" }, { value: "opus[1m]", name: "Opus (1M context)", description: "Opus 5 with 1M context · Best for everyday, complex tasks" }, { value: "sonnet", name: "Sonnet 5", description: "Sonnet 5 · Efficient for routine tasks" }, ...customModel] }, { id: "effort", type: "select", currentValue: "default", options: [{ value: "default" }, { value: "low" }, { value: "high" }, { value: "xhigh" }] }] });
    return offered({ sessionId: id, modes: { currentModeId: "agent", availableModes: [{ id: "agent" }, { id: "ask" }] }, models: process.env.FAKE_ACP_NO_MODELS ? undefined : { currentModelId: ranModel(), availableModels: grokCalls ? grokModels() : [{ modelId: "fake-a" }, { modelId: "fake-b" }] } }); }
  if (m.method === "session/load") { call("session/load", m.params.sessionId, given(m.params)); if (m.params.sessionId === "sess_busy") return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "Claude Code process exited with code 1. stderr: Error: Session sess_busy is running as a background session (sess_busy). Run `claude attach sess_busy` to open it, or `claude stop sess_busy` first to resume it here." } } }); if (!process.env.FAKE_ACP_ALLOW_LOAD) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "load not supported" } }); sessions.set(m.params.sessionId, { cwd: m.params.cwd, prompts: [], loaded: true, given: m.params.mcpServers || [], mcp: (m.params.mcpServers || []).length, mcpUrl: given(m.params).mcpUrl || null, mcpStdio: ownStdio(m.params), raw: m.params._meta?.claudeCode?.emitRawSDKMessages ?? false, hooks: hooksOf(m.params), dirs: dirsOf(m.params), plugins: pluginsOf(m.params) }); await connectMcp(sessions.get(m.params.sessionId)); whenCommands(m.params.sessionId, () => sayCommands(m.params.sessionId)); if (process.env.FAKE_ACP_LATE_REPLAY) lateReplay(m.params.sessionId); return reply(process.env.FAKE_ACP_CONFIG ? { modes: { currentModeId: "default", availableModes: [{ id: "default" }, { id: "plan" }, { id: "bypassPermissions" }] }, configOptions: [{ id: "model", type: "select", currentValue: "default", options: [{ value: "default", name: "Default (recommended)", description: "Opus (1M context)" }, { value: "opus[1m]", name: "Opus (1M context)", description: "Opus 5 with 1M context · Best for everyday, complex tasks" }, { value: "sonnet", name: "Sonnet 5", description: "Sonnet 5 · Efficient for routine tasks" }, ...customModel] }, { id: "effort", type: "select", currentValue: "default", options: [{ value: "default" }, { value: "low" }, { value: "high" }, { value: "xhigh" }] }] } : {}); }
  // A session reattached without its history replayed, and one let go of (sent only where they are declared).
  // A session resumed while it is open here, under FAKE_ACP_SAVED_DIR, is torn down and opened again with what the
  // resume gives it, as Claude's adapter does with a live session opened with other settings: Claude Code's exit writes
  // its totals first, and the resumed query goes on from them.
  // FAKE_ACP_REOPENS_ON: the resumed session runs on that model and says so. FAKE_ACP_REOPENS_SAYS: it says that model
  // and runs on its default, as Claude Code did on 11-17 with a model it could not restore (its adapter named it all the same).
  if (m.method === "session/resume" && process.env.FAKE_ACP_SAVED_DIR && sessions.get(m.params.sessionId)?.modelsSpent) { const live = sessions.get(m.params.sessionId); savedTotals.set(m.params.sessionId, { costSpent: live.costSpent, modelsSpent: structuredClone(live.modelsSpent) }); }
  if (m.method === "session/resume") { call("session/resume", m.params.sessionId, given(m.params)); if (process.env.FAKE_ACP_RESUME_GATE) while (!existsSync(process.env.FAKE_ACP_RESUME_GATE)) await new Promise((r) => setTimeout(r, 20)); if (resumeFails(m.params.sessionId)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "this session cannot be resumed" } } }); const fork = forks.get(m.params.sessionId); const live = fork ? sessions.get(m.params.sessionId) : null; sessions.set(m.params.sessionId, { ...(live?.offer ? { offer: live.offer } : {}), ...(live?.mode ? { mode: live.mode } : {}), ...(live?.forkOf ? { forkOf: live.forkOf } : {}), cwd: m.params.cwd, prompts: fork ? [...fork.prompts] : [], loaded: true, given: m.params.mcpServers || [], mcp: (m.params.mcpServers || []).length, mcpUrl: given(m.params).mcpUrl || null, mcpStdio: ownStdio(m.params), raw: m.params._meta?.claudeCode?.emitRawSDKMessages ?? false, hooks: hooksOf(m.params), dirs: dirsOf(m.params), plugins: pluginsOf(m.params) }); await connectMcp(sessions.get(m.params.sessionId)); whenCommands(m.params.sessionId, () => sayCommands(m.params.sessionId)); Object.assign(sessions.get(m.params.sessionId), structuredClone(savedTotals.get(m.params.sessionId) || {})); const says = process.env.FAKE_ACP_REOPENS_SAYS; const on = process.env.FAKE_ACP_REOPENS_ON || says; if (says) Object.assign(sessions.get(m.params.sessionId), { model: "default", config: { model: "default" } }); else if (on) Object.assign(sessions.get(m.params.sessionId), { model: on, config: { model: on } }); return reply({ modes: live?.offer?.modes ? { ...live.offer.modes, currentModeId: live.mode || live.offer.modes.currentModeId } : { currentModeId: "agent", availableModes: [{ id: "agent" }, { id: "ask" }] }, ...(on ? { configOptions: [{ id: "model", type: "select", currentValue: on, options: [{ value: "default" }, { value: "opus[1m]" }, { value: "sonnet" }, ...customModel] }, { id: "effort", type: "select", currentValue: "default", options: [{ value: "default" }, { value: "low" }, { value: "high" }, { value: "xhigh" }] }] } : {}) }); }
  // FAKE_ACP_FORK_GATE: a fork is asked (logged, `fork asked`), and made once that file exists.
  if (m.method === "session/fork") { const from = sessions.get(m.params.sessionId); if (!from) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "unknown session" } }); const forkGate = process.env.FAKE_ACP_FORK_GATE; if (forkGate) { call("fork asked", m.params.sessionId); while (!existsSync(forkGate)) await new Promise((r) => setTimeout(r, 10)); } const id = `fork_${Math.random().toString(36).slice(2, 10)}`; forks.set(id, { prompts: [...from.prompts] }); call("session/fork", id, { from: m.params.sessionId, ...given(m.params) }); sessions.set(id, { cwd: m.params.cwd, prompts: [...from.prompts], forkOf: m.params.sessionId, given: m.params.mcpServers || [], mcp: (m.params.mcpServers || []).length, mcpUrl: ownUrl(m.params) || null, mcpStdio: ownStdio(m.params), raw: m.params._meta?.claudeCode?.emitRawSDKMessages ?? false, hooks: hooksOf(m.params), ...(from.mode ? { mode: from.mode } : {}) }); await connectMcp(sessions.get(id)); const offer = from.offer || {}; const su = sessions.get(id); if (offer.modes) { su.offer = offer; su.mode ||= from.mode || offer.modes.currentModeId; } return reply({ sessionId: id, ...(offer.modes ? { modes: { ...offer.modes, currentModeId: from.mode || offer.modes.currentModeId } } : {}), ...(offer.configOptions ? { configOptions: offer.configOptions } : {}), ...(offer.models ? { models: offer.models } : {}) }); }
  if (m.method === "session/delete") { if (process.env.FAKE_ACP_DELETE_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_DELETE_MS))); call("session/delete", m.params.sessionId); sessions.delete(m.params.sessionId); forks.delete(m.params.sessionId); return reply({}); }
  // A session closed saves its running totals for the query that resumes it, as Claude Code writes them as it exits —
  // except while FAKE_ACP_UNSAVED names a file that exists: Claude Code killed before it wrote, what it saved before stays.
  if (m.method === "session/close") { call("session/close", m.params.sessionId); const closing = sessions.get(m.params.sessionId); if (closing?.modelsSpent && !(process.env.FAKE_ACP_UNSAVED && existsSync(process.env.FAKE_ACP_UNSAVED))) savedTotals.set(m.params.sessionId, { costSpent: closing.costSpent, modelsSpent: structuredClone(closing.modelsSpent) }); sessions.delete(m.params.sessionId); return reply({}); }
  if (m.method === "session/list" && process.env.FAKE_ACP_LIST_GATE) {
    call("session/list", null);
    while (!existsSync(process.env.FAKE_ACP_LIST_GATE)) await new Promise((r) => setTimeout(r, 20));
  }
  if (m.method === "session/list") return reply({ sessions: process.env.FAKE_ACP_ALLOW_LOAD ? [{ sessionId: "sess_old1", cwd: process.cwd(), title: "Old chat from the terminal", updatedAt: "2026-09-12T10:00:00.000Z" }, { sessionId: "sess_old2", cwd: process.cwd(), title: "Another", updatedAt: "2026-09-11T10:00:00.000Z" }, { sessionId: "sess_busy", cwd: process.cwd(), title: "Open in a terminal", updatedAt: "2026-09-13T00:00:00.000Z" }] : [] });
  // FAKE_ACP_FORK_MODE_FAIL: a fork's mode is never set, its set_mode failing.
  if (m.method === "session/set_mode" && process.env.FAKE_ACP_FORK_MODE_FAIL && sessions.get(m.params.sessionId)?.forkOf) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error" } });
  if (m.method === "session/set_mode") { if (process.env.FAKE_ACP_SLOW_MODE_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_SLOW_MODE_MS))); const s = sessions.get(m.params.sessionId); if (s) { s.mode = m.params.modeId; s.onMode?.(); } call("session/set_mode", m.params.sessionId, { modeId: m.params.modeId }); return reply({}); }
  if (m.method === "session/set_config_option" && agy) {
    const s = sessions.get(m.params.sessionId); const o = agyOpts(s).find((x) => x.id === m.params.configId);
    if (!o || !o.options.some((x) => x.value === m.params.value)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Invalid params" } });
    call("session/set_config_option", m.params.sessionId, { configId: m.params.configId, value: m.params.value });
    if (s) (s.config ||= {})[m.params.configId] = m.params.value;
    return reply({ configOptions: agyOpts(s) });
  }
  if (m.method === "session/set_config_option" && process.env.FAKE_ACP_PARAMS) {
    const s = sessions.get(m.params.sessionId); const o = paramOpts(s).find((x) => x.id === m.params.configId);
    if (!o) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Invalid params", data: { message: `Unknown model config option: ${m.params.configId}` } } });
    if (!o.options.some((x) => x.value === m.params.value)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Invalid params", data: { message: `Invalid value for ${m.params.configId}: ${m.params.value}` } } });
    if (s) { (s.config ||= {})[m.params.configId] = m.params.value; if (m.params.configId === "model") { delete s.config.effort; delete s.config.thinking; delete s.config.fast; } (s.sets ||= []).push(`${m.params.configId}=${m.params.value}`); }
    return reply({ configOptions: paramOpts(s) });
  }
  // FAKE_ACP_KEEPS_MODEL: a set of the model the agent does not take — it stays on that one, and its answer names it.
  // FAKE_ACP_STUCK_ON: once its session is on that model, a later set of another is not taken, its answer naming that one.
  if (m.method === "session/set_config_option") { const s = sessions.get(m.params.sessionId); const stuck = process.env.FAKE_ACP_STUCK_ON; const value = m.params.configId === "model" && process.env.FAKE_ACP_KEEPS_MODEL ? process.env.FAKE_ACP_KEEPS_MODEL : m.params.configId === "model" && stuck && s?.model === stuck ? stuck : m.params.value; if (s) { (s.config ||= {})[m.params.configId] = value; if (m.params.configId === "model") s.model = value; } const cfgOpts = [{ id: "model", type: "select", currentValue: s?.config?.model || "default", options: [{ value: "default" }, { value: "opus[1m]" }, { value: "sonnet" }, ...customModel] }, { id: "effort", type: "select", currentValue: s?.config?.effort || "default", options: [{ value: "default" }, { value: "low" }, { value: "high" }, { value: "xhigh" }] }]; return reply({ configOptions: cfgOpts }); }
  if (m.method === "session/set_model") { const s = sessions.get(m.params.sessionId); if (s) s.model = m.params.modelId; return reply({}); }
  // The words go into a `~steerable` turn; with no turn running they are handed back where the host asked for that
  // (`promptRequired`), and start a turn of their own where it did not (claude-agent-acp's default).
  if (m.method === "_session/steering") {
    if (!process.env.FAKE_ACP_STEERING) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
    const { sessionId, prompt, _meta } = m.params || {}; const s = sessions.get(sessionId);
    if (!s) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "Session not found" } } });
    if (!Array.isArray(prompt) || !prompt.length) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "steer params require a non-empty prompt array" } });
    const words = prompt.map((p) => p.text || "").join(""); const idle = _meta?.steering?.idleBehavior ?? null;
    const pictures = prompt.filter((p) => p.type === "image").length;
    call("_session/steering", sessionId, { words, idle, ...(pictures ? { images: pictures } : {}) });
    if (!s.onSteer) return reply(idle === "promptRequired" ? { outcome: "promptRequired", reason: "noRunningTurn" } : { outcome: "startedNewTurn" });
    const gate = process.env.FAKE_ACP_STEER_GATE;
    const answer = () => (gate && !existsSync(gate) ? setTimeout(answer, 20) : reply({ outcome: "injected" }));
    answer();
    return s.onSteer(words, pictures);
  }
  // A fork whose hooks reach nobody (FAKE_ACP_FORK_HOOKS_LOST), cancelled: said in FAKE_ACP_CALLS.
  if (m.method === "session/cancel" && lostHook(sessions.get(m.params?.sessionId) || {})) call("session/cancel", m.params.sessionId);
  // A `~rfdsub-bg` sub-agent's own session cancelled (ACP's sub-agents RFD grants `cancel`): that sub-agent alone stops,
  // as Claude's adapter stops its task; its parent's session goes on.
  if (m.method === "session/cancel") for (const s of sessions.values()) if (s.bgChild && s.bgChild.kid === m.params?.sessionId) { const stop = s.bgChild.stop; s.bgChild = null; return void stop(); }
  // A `~steps` turn cancelled: it ends cancelled, and its session keeps what it did; under FAKE_ACP_STEP_CANCEL_GATE, once
  // that file is there.
  if (m.method === "session/cancel" && sessions.get(m.params?.sessionId)?.stepping != null) { const s = sessions.get(m.params.sessionId); const id = s.stepping; s.stepping = null; s.onSteer = null; s.kept = [...s.done]; const gate = process.env.FAKE_ACP_STEP_CANCEL_GATE; const end = () => (gate && !existsSync(gate) ? setTimeout(end, 20) : write({ jsonrpc: "2.0", id, result: { stopReason: "cancelled", usage: STEP_USAGE } })); return void end(); }
  // A `~dropcall` turn cancelled while its MCP call waits: the call is dropped, and the turn ends cancelled.
  if (m.method === "session/cancel") sessions.get(m.params?.sessionId)?.dropCall?.abort();
  // A `~agysteer` turn cancelled: the prompt it works under ends cancelled, as agy ends one.
  if (m.method === "session/cancel" && agySteers && sessions.get(m.params?.sessionId)?.agyAt != null) { const s = sessions.get(m.params.sessionId); const id = s.agyAt; s.agyAt = null; return void write({ jsonrpc: "2.0", id, result: { stopReason: "cancelled", usage: agySpent(100, 10) } }); }
  // A fork that weighs (k16), cancelled: its prompt ends cancelled, at once where it waits at its gate, else as it reaches it.
  if (m.method === "session/cancel") { const s = sessions.get(m.params?.sessionId); if (s?.forkOf) { s.weighStopped = true; s.weighStop?.(); } }
  // A `~leftcmd` turn cancelled: the shell it ran its command in is ended, and not what the shell ran.
  if (m.method === "session/cancel") { const s = sessions.get(m.params?.sessionId); try { s?.leftShell?.kill(); } catch {} if (s) s.leftShell = null; }
  // Prompts waiting in Claude's queue are dropped by a cancel, answered cancelled; then the turn's own cancel.
  if (m.method === "session/cancel") for (const p of sessions.get(m.params?.sessionId)?.waiting?.splice(0) || []) write({ jsonrpc: "2.0", id: p.id, result: { stopReason: "cancelled" } });
  // A `~queue` turn cancelled: what waits in its queue is dropped, answered cancelled, and so is the prompt the turn runs
  // under — its own, or the queued one its echo took it over with —; its session keeps what it did, as a `~steps` turn's
  // does (claude-agent-acp 0.117.1, the parity probe's `queueCancel`).
  if (m.method === "session/cancel" && sessions.get(m.params?.sessionId)?.queue) { const s = sessions.get(m.params.sessionId); const q = s.queue; s.queue = null; s.queueing = null; q.cancelled = true; s.kept = [...q.done]; for (const p of q.waiting.splice(0)) write({ jsonrpc: "2.0", id: p.id, result: { stopReason: "cancelled" } }); for (const id of q.joined.splice(0)) write({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } }); if (q.active != null) write({ jsonrpc: "2.0", id: q.active, result: { stopReason: "cancelled" } }); return; }
  if (m.method === "session/cancel") { const s = sessions.get(m.params?.sessionId); if (s?.onSteer) { s.queueing = null; s.onQueued = null; s.onSteer = null; const gate = process.env.FAKE_ACP_CANCEL_GATE; const end = () => (gate && !existsSync(gate) ? setTimeout(end, 20) : write({ jsonrpc: "2.0", id: s.steerable, result: { stopReason: "cancelled" } })); end(); return; } if (s && s.hung != null) { write(s.hungFails ? { jsonrpc: "2.0", id: s.hung, error: { code: -32603, message: "Internal error", data: { errorKind: "overloaded", details: "Overloaded" } } } : { jsonrpc: "2.0", id: s.hung, result: { stopReason: "cancelled" } }); s.hung = null; s.hungFails = false; } return; }
  if (m.method === "session/prompt") {
    const { sessionId, prompt } = m.params; const s = sessions.get(sessionId); if (!s) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "Session not found" } } });
    if (!m.dequeued) seen("prompt", sessionId, { text: prompt.map((p) => p.text || "").join(""), running: s.agyAt != null || !!s.queueing || !!(process.env.FAKE_ACP_CLAUDE && s.open?.size) });
    const unknown = (process.env.FAKE_ACP_UNKNOWN_HELD || "").split(",").filter(Boolean);
    for (const name of heldArgs()?.["--excluded-tools"] || []) if (unknown.includes(name)) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Info: Unknown tool name in the tool excludedlist: "${name}"` } });
    // A prompt sent while a turn that takes them runs (`~steerable`, `~queue`): queued, for that turn to fold in.
    // Its pictures are counted (`images`), and its echo carries them as Claude's raw user message does. Once
    // <gate>/refusequeue exists, the next one is refused at once, unechoed and unrecorded, and the file goes.
    const refusing = s.queueing && process.env.FAKE_ACP_QUEUE_GATE ? join(process.env.FAKE_ACP_QUEUE_GATE, "refusequeue") : "";
    if (refusing && existsSync(refusing)) { rmSync(refusing, { force: true }); return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "the prompt was refused as sent" } } }); }
    if (s.agyAt != null) {
      const words = prompt.map((p) => p.text || "").join("");
      if (s.agyAsking) { call("prompt while asking", sessionId, { words }); return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "a prompt is already running" } } }); }
      // `~agyrefuse` in the words: refused with no question of its own on the way, as agy refuses a prompt it cannot take.
      if (/~agyrefuse\b/.test(words)) { call("agy refused", sessionId, { words }); return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "the prompt could not be taken" } } }); }
      call("agy prompt", sessionId, { words });
      write({ jsonrpc: "2.0", id: s.agyAt, result: { stopReason: "end_turn", usage: agySpent(100, 10) } });
      s.agyAt = m.id;
      s.agyLastInput = words;
      const last = !/~again\b/.test(words);
      const work = s.agyCall;
      // Sent while its hooks at Stop ran (FAKE_ACP_AGY_HOOKS), it goes on once they let the turn end, its model reading
      // the words as the person's; its model's call that reads them has its hook before it, as each has.
      const stopping = s.agyStopping;
      const heardThem = async () => {
        await stopping;
        s.agyInvocation = 0;
        await agyBeforeModel(sessionId, s);
        agySays(sessionId, `heard:${words} `);
      };
      if (work) {
        // A turn whose steps call Filament's tools (`~agycall`) goes on under the new prompt: one step of its own, then
        // its answer — unless another prompt took the turn over meanwhile, which answers it.
        setTimeout(async () => {
          await heardThem();
          if (!last) return;
          const id = `agystep_${m.id}`;
          notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, ...work.shape, status: "in_progress" });
          await work.step();
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
          if (s.agyAt !== m.id) return;
          await agyBeforeModel(sessionId, s);
          if (s.agyAt !== m.id) return;
          s.agyAt = null;
          reply({ stopReason: "end_turn", usage: agySpent(200, 20) });
        }, 20);
        return;
      }
      setTimeout(async () => {
        await heardThem();
        if (!last) {
          if (s.agyBg) notify(sessionId, { sessionUpdate: "usage_update", used: 16000, size: 1000000 });
          return;
        }
        if (s.agyAt !== m.id) return;
        // `~agymcp <server>_<tool>` in its words: its model calls that tool on them, as a `~agymcp` turn does — refused
        // at its ask, the turn ends there, no hook of its end running.
        const mcp = /~agymcp\s+(\S+)/.exec(words);
        if (mcp && !(await agyMcpCall(sessionId, s, mcp[1]))) {
          if (s.agyAt === m.id) s.agyAt = null;
          return write({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn", usage: agySpent(200, 20) } });
        }
        if (s.agyAt !== m.id) return;
        s.agyAt = null;
        reply({ stopReason: "end_turn", usage: agySpent(200, 20) });
      }, 20);
      return;
    }
    if (s.queueing) { const words = prompt.map((p) => p.text || "").join(""); const pictures = prompt.filter((p) => p.type === "image"); call("queued prompt", sessionId, { words, ...(pictures.length ? { images: pictures.length } : {}) }); s.open?.add(m.id); s.queueing.push({ id: m.id, words, pictures }); s.onQueued?.(); return; }
    // One sent while another runs that no turn folds in waits for the session's prompts to be answered (Claude's queue).
    if (process.env.FAKE_ACP_CLAUDE && s.open?.size && !m.dequeued) { const pictures = prompt.filter((p) => p.type === "image").length; call("queued prompt", sessionId, { words: prompt.map((p) => p.text || "").join(""), ...(pictures ? { images: pictures } : {}) }); (s.waiting ||= []).push(m); return; }
    if (process.env.FAKE_ACP_CLAUDE) (s.open ||= new Set()).add(m.id);
    if (process.env.FAKE_ACP_COMMANDS_GATE && !s.commandsOut) await new Promise((r) => (s.onCommandsOut = r));
    if (process.env.FAKE_ACP_FAIL_KIND) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: process.env.FAKE_ACP_FAIL_KIND } } });
    if (process.env.FAKE_ACP_FAIL_SAID) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: process.env.FAKE_ACP_FAIL_SAID } } });
    const sent = prompt.map((p) => p.text || "").join("");
    const most = Number(process.env.FAKE_ACP_OVERFLOW_SEEDED) || 0;
    if (process.env.FAKE_ACP_OVERFLOW_SEEDED && /Earlier conversation \(from another assistant/.test(sent)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: `Internal error: Prompt is too long${most > 1 ? `: ${most + 200} tokens > ${most} maximum` : ""}`, data: { errorKind: "invalid_request" } } });
    const text = personWords(sent);
    s.prompts.push(text);
    // agy's hook before its prompt's first model call (`agyBeforeModel`), and after each step of calls below
    // (`agyStepped`) before the model call that reads their results.
    const agyStepped = () => (agySteers ? agyBeforeModel(sessionId, s) : Promise.resolve([]));
    // agy's model goes on once FAKE_ACP_TICK_DIR's file `name` is there (taken, for the next turn's), its prompt running
    // meanwhile (`agyAt`): a cancel answers it cancelled, and a prompt sent then takes the turn over, either ending the
    // wait with no file taken. → whether it goes on.
    const agyGate = async (/** @type {string} */ name) => {
      if (!process.env.FAKE_ACP_TICK_DIR) return true;
      const at = join(process.env.FAKE_ACP_TICK_DIR, name);
      s.agyAt = m.id;
      while (!existsSync(at) && !dying && s.agyAt === m.id) await new Promise((r) => setTimeout(r, 20));
      if (s.agyAt !== m.id) return false;
      s.agyAt = null;
      rmSync(at, { force: true });
      return true;
    };
    if (agySteers) {
      s.agyLastInput = sent;
      s.agyInvocation = 0;
      await agyStepped();
    }
    // `~cleared`: the session's running totals begin again first, as Claude Code's /clear begins them (`costSoFar`) —
    // by model too, its results counted from nothing, under a Claude session of its own — and it says so in its raw
    // `conversation_reset` (below, once the prompt's echo is out), which names a new conversation.
    const cleared = /~cleared\b/i.test(text) ? s.claudeId || sessionId : null;
    if (cleared) Object.assign(s, { costSpent: 0, modelsSpent: {}, results: 0, loaded: false, claudeId: `cleared_${Math.random().toString(36).slice(2, 10)}` });
    if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify({ sessionId, cwd: s.cwd, config: s.config || null, model: s.model || (process.argv.includes("--model") ? process.argv[process.argv.indexOf("--model") + 1] : null), text, prompt: sent, images: prompt.filter((p) => p.type === "image").length, resources: prompt.filter((p) => p.type === "resource").length, mcp: s.mcp || 0, mcpUrl: s.mcpUrl || null, mcpInit: s.mcpInit ?? null, mcpTools: s.mcpTools ?? null, mcpVia: s.mcpVia || (s.mcpUrl ? "http" : null), disableBuiltIn: !!s.disableBuiltIn, loaded: !!s.loaded, raw: s.raw || false }) + "\n");
    // The prompt that carries a cancelled `~steps` turn on, known by its heads (core/relay-words.js `carryOnPrompt`):
    // what the session kept of it, and the words it heard last — or, where they say `~failkept`, its failure,
    // overloaded, as an adapter fails a prompt. Any other prompt after a cancel is a turn of its own, but its own
    // compaction, which keeps what the turn did (FAKE_ACP_OWN_COMPACT).
    const carried = s.kept && CARRY_ON_HEAD.test(text) ? s.kept : null;
    if (!(process.env.FAKE_ACP_OWN_COMPACT && /^\/compact\b/.test(text))) s.kept = null;
    if (carried) {
      const kept = carried;
      const words = text.split(CARRY_ON_HEAD).pop();
      if (/~failkept\b/.test(words)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "overloaded", details: "Overloaded" } } });
      // The cancelled turn's `~keptcall <tool> <json>`: a call of one of Filament's own tools as the turn goes on, announced
      // as Claude's adapter announces one, its answer said after the words heard.
      const call = s.keptCall;
      s.keptCall = null;
      let answer = "";
      if (call) {
        const [name, args] = [call[1], JSON.parse(call[2])];
        const toolName = `mcp__filament__${name}`;
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "c_kept", status: "pending", title: toolName, kind: "other", rawInput: args, _meta: { claudeCode: { toolName } } });
        const r = await askFilament(s, name, args);
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "c_kept", status: r.error || r.result?.isError ? "failed" : "completed" });
        answer = ` ${r.error ? `mcperr:${r.error.message}` : `mcp:${(r.result?.content || []).map((c) => c.text).join("")}`}`;
      }
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `kept:${kept.join(",")} heard:${words}${answer}` } });
      // FAKE_ACP_KEPT_STOP: how it ends (`refusal`: its model's provider refused it), else as a turn ends well.
      return reply({ stopReason: process.env.FAKE_ACP_KEPT_STOP || "end_turn", usage: STEP_USAGE });
    }
    // `~failsecond`: the session's next prompt fails, overloaded, as an adapter fails one; this one goes on as it says.
    if (s.failNext) { s.failNext = false; return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "overloaded", details: "Overloaded" } } }); }
    if (/~failsecond\b/i.test(text)) s.failNext = true;
    // `~pricesecond`: the session's next prompt is answered as `~priced` answers, what it spent said.
    if (s.priceNext) { s.priceNext = false; notify(sessionId, { sessionUpdate: "usage_update", used: 2156, size: 200000, cost: costSoFar(s, 0.0309) }); return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 46, cachedReadTokens: 100, cachedWriteTokens: 2000, totalTokens: 2156 } }); }
    if (/~pricesecond\b/i.test(text)) s.priceNext = true;
    if (/~slowstart\b/i.test(text)) {
      // Silent before the first output.
      const gate = process.env.FAKE_ACP_HOLD_GATE;
      if (gate) while (!existsSync(join(gate, "slowstart"))) await new Promise((r) => setTimeout(r, 20));
      else await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_SLOW_MS) || 20000));
    }
    // Claude's adapter's marks for the scripted turns below (FAKE_ACP_CLAUDE): each chunk names its model call and each
    // call its tool, and its raw SDK messages come under the session it prompted, a sub-agent's marked by its parent.
    const claude = !!process.env.FAKE_ACP_CLAUDE;
    const raw = (message) => {
      if (message.type === "result") s.resulted = true;
      if (claude && wantsRaw(s.raw, message)) write({ jsonrpc: "2.0", method: "_claude/sdkMessage", params: { sessionId, message } });
    };
    // The prompt's echo, as its cycle takes it.
    s.resulted = false;
    raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [{ type: "text", text: sent }] } });
    if (cleared) raw({ type: "conversation_reset", new_conversation_id: `conv_${Math.random().toString(36).slice(2, 10)}`, uuid: `reset_${s.prompts.length}`, session_id: cleared, trigger: "clear" });
    // The agent's own compaction, asked for (AC5-5): `/compact [what to keep]`, as Claude's adapter says a manual one.
    if (process.env.FAKE_ACP_OWN_COMPACT && /^\/compact\b/.test(text)) {
      if (process.env.FAKE_ACP_OWN_COMPACT === "refuse") return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: compaction is unavailable" } });
      const told = text.replace(/^\/compact\s*/, "");
      call("own compact", sessionId, { told });
      await preCompactHook(s, sessionId, "manual", told);
      const own = compacting(sessionId, "u_own", raw, true);
      own.start();
      const gate = process.env.FAKE_ACP_OWN_COMPACT_GATE;
      if (gate) {
        s.hung = m.id;
        while (!existsSync(gate) && s.hung === m.id) await new Promise((r) => setTimeout(r, 20));
        if (s.hung !== m.id) return; // cancelled: session/cancel answered the prompt
        s.hung = null;
      }
      if (process.env.FAKE_ACP_OWN_COMPACT === "fail") {
        own.end({ error: "Not enough messages to compact." });
        return reply({ stopReason: "end_turn" });
      }
      // `keeps`: one that makes next to no room, as Claude Code's keeps whole what came after the person's newest message.
      const keeps = process.env.FAKE_ACP_OWN_COMPACT === "keeps";
      const keptAnswer = process.env.FAKE_ACP_KEPT_ANSWER && s.answered ? [s.answered] : null;
      own.end({ pre: keeps ? 180000 : 120000, post: keeps ? 175000 : 18000, ms: 31000, summary: `Kept: ${s.prompts.slice(0, -1).join(" | ")}${told ? ` (keeping ${told})` : ""}`, kept: keptAnswer });
      s.prompts = [`[compacted${told ? ` keeping ${told}` : ""}: ${s.prompts.slice(0, -1).join(" | ")}]`];
      return reply({ stopReason: "end_turn", usage: { inputTokens: 30, outputTokens: 900, cachedReadTokens: 119000, cachedWriteTokens: 0, totalTokens: 119930 } });
    }
    // A fork that weighs the person's message beside its session's running turn (k16, steer-fork.js
    // CODER_STEER_FORK_NOTE): it says what it was forked with and heard (`weigh fork`). Where the message says
    // `~forktries`, it first says it will look (a message of its own, as Claude says one before its calls) and tries, each
    // by its hook before it: a Read of a.txt, announced as Claude announces one, a Read two folders up, an Edit of a.txt,
    // a Bash, Filament's tasks and recall and a tool Filament's server never listed; then it calls tasks and recall over
    // its own MCP address. It says each answer (`fork tried`). It waits for FAKE_ACP_WEIGH_GATE where set — a
    // session/cancel meanwhile ends its prompt cancelled (`weigh fork cancelled`) — then gives its verdict, a message of
    // its own: a question's (`~asks`), more work's (`~more`), else a correction; and ends with its Stop hook.
    const sideQuestion = sent.startsWith("Answer this side question using the conversation so far.");
    if (sideQuestion || sent.startsWith("[Filament: from here on you are a fork of the agent whose conversation is above: a copy")) {
      await afterHook(s, sessionId, "UserPromptSubmit", { prompt: sent });
      const message = sent.slice(sent.lastIndexOf("\n\n") + 2);
      call(sideQuestion ? "side fork" : "weigh fork", sessionId, { from: s.forkOf || null, heard: s.prompts.slice(0, -1), message, mcpUrl: s.mcpUrl || null, hooks: Object.keys(s.hooks || {}), mode: s.mode || null, model: setTo(s) || null });
      if (/~forktries\b/.test(message)) {
        notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Let me look at the folder first." }, messageId: "wf_m1" });
        const file = join(s.cwd || ".", "a.txt");
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "wf_r", title: "Read a.txt", kind: "read", status: "pending", rawInput: { file_path: file }, locations: [{ path: file }] });
        const hook = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ rawInput) => preToolHook(s, sessionId, { toolCallId: id, name, rawInput });
        const read = await hook("wf_r", "Read", { file_path: file });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "wf_r", status: "completed" });
        const away = await hook("wf_o", "Read", { file_path: join(s.cwd || ".", "..", "..", "elsewhere.txt") });
        const edit = await hook("wf_e", "Edit", { file_path: file, old_string: "a", new_string: "b" });
        const bash = await hook("wf_b", "Bash", { command: "ls" });
        const tasksHook = await hook("wf_t", "mcp__filament__tasks", { action: "show" });
        const recallHook = await hook("wf_c", "mcp__filament__filament_recall", {});
        const unlisted = await hook("wf_u", "mcp__filament__nonesuch", {});
        /** @param {string} name @param {any} args */
        const mcp = (name, args) => (s.mcpUrl ? fetch(s.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }) }).then((x) => x.json()).catch((e) => ({ error: { message: e.message } })) : Promise.resolve(null));
        /** @param {any} r */
        const said = (r) => (r?.result?.content || []).map((/** @type {any} */ c) => c.text).join("") || r?.error?.message || null;
        const tasks = await mcp("tasks", { action: "show" });
        const recall = await mcp("filament_recall", {});
        /** @param {any} d */
        const how = (d) => d?.decision ?? "carry on";
        call("fork tried", sessionId, { listed: (s.mcpList || []).map((/** @type {any} */ t) => t.name), read: how(read), readWhy: read?.reason ?? null, away: how(away), awayWhy: away?.reason ?? null, edit: how(edit), editWhy: edit?.reason ?? null, bash: how(bash), bashWhy: bash?.reason ?? null, tasksHook: how(tasksHook), recallHook: how(recallHook), unlisted: how(unlisted), unlistedWhy: unlisted?.reason ?? null, tasks: said(tasks), recall: said(recall), recallError: recall?.result?.isError === true });
      }
      const gate = process.env.FAKE_ACP_WEIGH_GATE;
      if (gate) await new Promise((/** @type {(v?: unknown) => void} */ r) => { s.weighStop = r; const look = () => (s.weighStopped || existsSync(gate) ? r() : setTimeout(look, 10)); look(); });
      if (s.weighStopped) {
        call("weigh fork cancelled", sessionId);
        return reply({ stopReason: "cancelled" });
      }
      const verdict = sideQuestion ? "The answer on the side." : /~asks\b/.test(message)
        ? "Verdict: question\nThe docs folder has three files.\nLetter: The person asked what the docs folder holds; it changes nothing of your work."
        : /~more\b/.test(message)
          ? 'Verdict: work\n```json\n[{"id": "docs", "name": "Read the docs folder"}]\n```\nLetter: The person wants the docs read too: take them after this.'
          : "Verdict: correction";
      await afterHook(s, sessionId, "Stop", { stop_hook_active: false, last_assistant_message: verdict });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: verdict }, messageId: "wf_m2" });
      return reply({ stopReason: "end_turn", usage: { inputTokens: 30, outputTokens: 40, cachedReadTokens: 9000, cachedWriteTokens: 100, totalTokens: 9170 } });
    }
    if (process.env.FAKE_ACP_TRANSCRIPT_FAIL && /Summarize the conversation below so that work can continue from your summary alone/.test(text)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "overloaded", details: "Overloaded" } } });
    if (text.startsWith("[Filament: this conversation has reached its compaction line.")) {
      if (s.forkOf) await afterHook(s, sessionId, "UserPromptSubmit", { prompt: text });
      if (process.env.FAKE_ACP_SUMMARY_FAIL) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "overloaded", details: "Overloaded" } } });
      if (process.env.FAKE_ACP_SUMMARY_TRIES) {
        const asked = await askClient("session/request_permission", { sessionId, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "no", name: "Reject", kind: "reject_once" }], toolCall: { toolCallId: "sum_edit", title: "Edit notes.md", kind: "edit", status: "pending" } });
        const tried = { permission: asked?.outcome?.optionId || asked?.outcome?.outcome || null };
        for (const [what, method, params] of [["write", "fs/write_text_file", { sessionId, path: join(s.cwd, "notes.md"), content: "x" }], ["terminal", "terminal/create", { sessionId, command: "echo", args: ["x"] }], ["read", "fs/read_text_file", { sessionId, path: join(s.cwd, "README.md") }]]) {
          const r = await askClient(method, params);
          tried[what] = r?.__error ? `error: ${r.__error.message}` : "ok";
        }
        // FAKE_ACP_SUMMARY_HOOKS: a command and a read go first to the hook before a call its session's settings give, as
        // Claude Code's calls do — a command the person's own rules allow would run unasked: each decision, or null.
        if (process.env.FAKE_ACP_SUMMARY_HOOKS) {
          const hook = async (/** @type {string} */ name, /** @type {any} */ input) => (await preToolHook(s, sessionId, { name, rawInput: input, toolCallId: `sum_${name}` }))?.decision ?? null;
          tried.hooks = { Bash: await hook("Bash", { command: "git commit -am x" }), Read: await hook("Read", { file_path: join(s.cwd, "README.md") }) };
          // …and the tools Filament's server listed it, which its prompt carries.
          tried.listed = listed(s).map((t) => t.name);
        }
        call("summary: tried", sessionId, tried);
      }
      const gate = process.env.FAKE_ACP_SUMMARY_GATE;
      if (gate) while (!existsSync(gate)) await new Promise((r) => setTimeout(r, 20));
      const reading = Date.now() + Number(process.env.FAKE_ACP_SUMMARY_READS_MS || 0);
      while (Date.now() < reading) { await askClient("fs/read_text_file", { sessionId, path: join(s.cwd, "README.md") }); await new Promise((r) => setTimeout(r, 100)); }
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "<analysis>Going through it.</analysis>\n" } });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `<summary>The session heard: ${s.prompts.slice(0, -1).join(" | ")}</summary>` } });
      if (process.env.FAKE_ACP_SUMMARY_REFUSE) notify(sessionId, { sessionUpdate: "usage_update", used: 945, size: 200000, cost: { amount: 0.0123, currency: "USD" } });
      return reply({ stopReason: process.env.FAKE_ACP_SUMMARY_REFUSE ? "refusal" : "end_turn", usage: { inputTokens: 5, outputTokens: 40, cachedReadTokens: 900, cachedWriteTokens: 0, totalTokens: 945 } });
    }
    const say = (sid, kind, words, msg) => notify(sid, { sessionUpdate: kind, content: { type: "text", text: words }, ...(claude ? { messageId: msg } : {}) });
    const named = (name, extra = {}) => (claude ? { _meta: { claudeCode: { toolName: name }, ...extra } } : Object.keys(extra).length ? { _meta: extra } : {});
    // A call of an MCP server's tool as the agent the fake plays announces one: agy 1.5's by its name alone (read live on
    // 1.5.14: `mcp_<server>_<tool>`, titled "Run mcp_<server>_<tool>", of no kind of its own, its input the arguments
    // with its own `toolSummary` beside them), any other's by Claude's name.
    const mcpAnnounced = (server, tool, input) =>
      agySteers
        ? { name: `mcp_${server}_${tool}`, title: `Run mcp_${server}_${tool}`, kind: "other", rawInput: { ...input, toolSummary: `Use ${tool}` } }
        : { title: `mcp__${server}__${tool}`, kind: "other", rawInput: input, ...named(`mcp__${server}__${tool}`) };
    const asst = (msg, content, parent = null, usage = null) => raw({ type: "assistant", parent_tool_use_id: parent, message: { id: msg, role: "assistant", content, ...(usage ? { usage } : {}) } });
    const res = (id, content, parent = null) => raw({ type: "user", parent_tool_use_id: parent, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
    // A call's start as Claude's adapter streams one (`~work`): announced bare as its model begins to write it, its input —
    // and the file it names (`path`) — on the update that follows; its end, which the caller sends, carries neither.
    // Another agent announces the call whole. `under`: the Task call a sub-agent's call runs under.
    const begins = (id, tool, kind, bare, title, input, { path = null, under = null } = {}) => {
      const at = path ? { locations: [{ path }] } : {};
      if (!claude) return notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, title, kind, status: "in_progress", rawInput: input, ...at });
      const meta = { _meta: { claudeCode: { toolName: tool, ...(under ? { parentToolUseId: under } : {}) } } };
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, title: bare, kind, status: "pending", rawInput: {}, ...meta });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, title, rawInput: input, ...at, ...meta });
    };
    // The plan's windows as Claude's adapter says them (AC3-6): beside the context's size once a model call has used
    // some, and raw where the session asked for them; the reset in epoch seconds.
    const planWindow = (info) => notify(sessionId, { sessionUpdate: "usage_update", used: 1200, size: 200000, _meta: { "_claude/rateLimit": info } });
    const inSeconds = (ms) => Math.round((Date.now() + ms) / 1000);
    // `/usage`: Claude Code's report, the figures raw on the synthetic message that carries its words (AC3-6).
    if (claude && text === "/usage") {
      call("/usage", sessionId, { persist: s.persist });
      if (process.env.FAKE_ACP_USAGE_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_USAGE_MS)));
      const gate = process.env.FAKE_ACP_USAGE_GATE;
      await gateOpen(gate);
      if (process.env.FAKE_ACP_USAGE === "fail") return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "the usage endpoint did not answer" } } }, gateTaken(gate));
      const none = process.env.FAKE_ACP_USAGE === "none";
      const limits = process.env.FAKE_ACP_USAGE && !none ? JSON.parse(process.env.FAKE_ACP_USAGE) : null;
      const session = { total_cost_usd: 0, total_api_duration_ms: 0, total_duration_ms: 1, total_lines_added: 0, total_lines_removed: 0, model_usage: {} };
      raw({ type: "assistant", parent_tool_use_id: null, message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "## Usage" }] }, ...(none ? {} : { usage_report: { session, rate_limits: limits } }), session_id: sessionId });
      if (process.env.FAKE_ACP_USAGE_TAIL_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_USAGE_TAIL_MS)));
      say(sessionId, "agent_message_chunk", "## Usage", "m_usage");
      return reply({ stopReason: "end_turn" }, gateTaken(gate));
    }
    if (/~limits\b/i.test(text)) {
      planWindow({ status: "allowed", rateLimitType: "five_hour", utilization: 0.42, resetsAt: inSeconds(2 * 3600_000) });
      raw({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.81, resetsAt: inSeconds(3 * 86_400_000) }, session_id: sessionId });
      say(sessionId, "agent_message_chunk", "Counted.", "m_lim1");
      return reply({ stopReason: "end_turn" });
    }
    if (/~spent\b/i.test(text) || process.env.FAKE_ACP_SPENT || (process.env.FAKE_ACP_SPENT_ON && text.includes(process.env.FAKE_ACP_SPENT_ON))) {
      // `~thinkfirst`: at work on the prompt first — a thought —, then the plan's wall. `~callfirst`: a read it made
      // first. `~noticefirst`: a model fallback's notice first, as a client that declares notices hears one (C21).
      if (/~thinkfirst\b/i.test(text)) say(sessionId, "agent_thought_chunk", "Looking first.", "t_spent");
      if (/~callfirst\b/i.test(text)) {
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "sp_r1", title: `Read ${s.cwd}/README.md`, kind: "read", status: "pending", rawInput: { file_path: `${s.cwd}/README.md` }, locations: [{ path: `${s.cwd}/README.md` }], ...named("Read") });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "sp_r1", status: "completed", content: [{ type: "content", content: { type: "text", text: "hello agent" } }], ...named("Read") });
      }
      if (/~noticefirst\b/i.test(text)) notify(sessionId, { sessionUpdate: "notice", severity: "warning", title: "Model fallback", description: "claude-opus-5-5 was overloaded, so it went on with claude-sonnet-5-5." });
      // Each with no word of a call of it, as an agent whose request goes ahead of its call's announcement, or says none:
      // `~writefirst`, spent-wrote.txt written through its client (`fs/write_text_file`); `~termfirst`, a command run there
      // (`terminal/create`); `~ownfirst`, a call of Filament's own envelope tool over the MCP server its session was given.
      // `~oddfirst`: an update of a kind no ACP schema has. `~weighfirst`: a model call of its own read from the cache,
      // nothing else, then the wall once FAKE_ACP_SPENT_GATE is there — a fork of its session may weigh a note meanwhile.
      if (/~writefirst\b/i.test(text)) await askClient("fs/write_text_file", { sessionId, path: join(s.cwd, "spent-wrote.txt"), content: "written before the wall\n" });
      if (/~termfirst\b/i.test(text)) await askClient("terminal/create", { sessionId, command: "echo", args: ["before the wall"] });
      if (/~ownfirst\b/i.test(text)) await askFilament(s, "envelope", {});
      if (/~oddfirst\b/i.test(text)) notify(sessionId, { sessionUpdate: "workspace_rewritten", paths: ["README.md"] });
      // `~planfirst`: a kind ACP's schema has that Filament does not draw yet, which says what it is: no act.
      if (/~planfirst\b/i.test(text)) notify(sessionId, { sessionUpdate: "plan_update", plan: { id: "p1", entries: [] } });
      if (/~weighfirst\b/i.test(text)) {
        asst("m_wf", [], null, { input_tokens: 20, cache_read_input_tokens: 9000, cache_creation_input_tokens: 200, output_tokens: 5, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 0 } });
        notify(sessionId, { sessionUpdate: "usage_update", used: 9220, size: 200000 });
        await gateOpen(process.env.FAKE_ACP_SPENT_GATE);
      }
      planWindow({ status: "rejected", rateLimitType: "five_hour", utilization: 1, resetsAt: inSeconds(3600_000), isUsingOverage: false, overageStatus: "rejected", overageDisabledReason: "out_of_credits" });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "rate_limit", details: "You've hit your 5-hour limit" } } });
    }
    // A whole turn as Claude's adapter streams one (HarnessV3-ACP AC1): a plan and a read, an edit that really writes
    // README.md, a command, a sub-agent, the closing words. In Claude's mode the raw SDK messages come first (the
    // adapter forwards one before it reads it), and the sub-agent is its own session (the client declared them).
    // Another agent: the same work, unnamed, no sub-agent.
    // Its own compaction in the middle of a turn's work (HarnessV4_Tasks C28): a read before it, a command after, the
    // closing words.
    if (/~midcompact\b/i.test(text)) {
      const file = `${s.cwd}/README.md`;
      say(sessionId, "agent_message_chunk", "Reading the readme.", "m1");
      asst("m1", [{ type: "text", text: "Reading the readme." }]);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "mc_r1", title: "Read File", kind: "read", status: "pending", rawInput: {}, ...named("Read") });
      asst("m1", [{ type: "tool_use", id: "mc_r1", name: "Read", input: { file_path: file } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "mc_r1", title: `Read ${file}`, rawInput: { file_path: file }, locations: [{ path: file }], ...named("Read") });
      res("mc_r1", "hello agent");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "mc_r1", status: "completed", content: [{ type: "content", content: { type: "text", text: "hello agent" } }], ...named("Read") });
      const mid = compacting(sessionId, "u_mc", raw, false);
      mid.start();
      mid.end({ pre: 180000, post: 31000, ms: 42000, summary: "Kept: the readme says hello agent." });
      say(sessionId, "agent_message_chunk", "Checking the tree.", "m2");
      asst("m2", [{ type: "text", text: "Checking the tree." }]);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "mc_b1", title: "Terminal", kind: "execute", status: "pending", rawInput: {}, ...named("Bash") });
      asst("m2", [{ type: "tool_use", id: "mc_b1", name: "Bash", input: { command: "git status --short", description: "See what changed" } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "mc_b1", title: "git status --short", rawInput: { command: "git status --short" }, ...named("Bash") });
      res("mc_b1", "clean");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "mc_b1", status: "completed", content: [{ type: "content", content: { type: "text", text: "clean" } }], ...named("Bash") });
      say(sessionId, "agent_message_chunk", "All clean.", "m3");
      asst("m3", [{ type: "text", text: "All clean." }]);
      return reply({ stopReason: "end_turn" });
    }
    // Claude compacting its own context mid-turn, as its adapter says it (`compacting`); then the turn goes on.
    if (/~compact\b/i.test(text)) {
      say(sessionId, "agent_message_chunk", "Reading.", "m1");
      asst("m1", [{ type: "text", text: "Reading." }]);
      if (claude) await preCompactHook(s, sessionId, "auto");
      const auto = compacting(sessionId, "u_c1", raw, false);
      auto.start();
      auto.end({ pre: 180000, post: 31000, ms: 42000, summary: "Kept: the reading so far." });
      say(sessionId, "agent_message_chunk", "Going on.", "m2");
      asst("m2", [{ type: "text", text: "Going on." }]);
      return reply({ stopReason: "end_turn" });
    }
    // Two model calls, each counted on its raw message as Claude's SDK counts it — every block of a call repeats its
    // usage — and the turn's usage their sum, as Claude's adapter says it (the Cache follows each call).
    if (/~cachecalls\b/i.test(text)) {
      const used = (input, read, wrote) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: wrote, output_tokens: 1 });
      const counted = (msg, content, usage) => raw({ type: "assistant", parent_tool_use_id: null, message: { id: msg, role: "assistant", content, usage } });
      say(sessionId, "agent_message_chunk", "Reading.", "m1");
      counted("m1", [{ type: "thinking", thinking: "Where to look." }], used(3, 0, 20000));
      counted("m1", [{ type: "text", text: "Reading." }], used(3, 0, 20000));
      say(sessionId, "agent_message_chunk", "Done.", "m2");
      counted("m2", [{ type: "text", text: "Done." }], used(8, 20000, 400));
      return reply({ stopReason: "end_turn", usage: { inputTokens: 11, outputTokens: 40, cachedReadTokens: 20000, cachedWriteTokens: 20400, totalTokens: 40451 } });
    }
    // The same compaction failing after its start (HarnessV3-TaskGraph-v2 TG2-D56: nothing was compacted).
    if (/~compactfail\b/i.test(text)) {
      const failing = compacting(sessionId, "u_cf", raw, false);
      failing.start();
      failing.end({ error: "Conversation too long to compact." });
      say(sessionId, "agent_message_chunk", "Going on uncompacted.", "m1");
      return reply({ stopReason: "end_turn" });
    }
    // The same compaction taking its time (TG2-D56): its end waits until the file named after the word exists, a
    // session/cancel meanwhile ending the prompt cancelled.
    const slow = /~slowcompact (\S+)/i.exec(text);
    if (slow) {
      const auto = compacting(sessionId, "u_slow", raw, false);
      auto.start();
      s.hung = m.id;
      while (!existsSync(slow[1]) && s.hung === m.id) await new Promise((r) => setTimeout(r, 20));
      if (s.hung !== m.id) return;
      s.hung = null;
      auto.end({ pre: 180000, post: 31000, ms: 42000, summary: "Kept: the reading so far, again." });
      say(sessionId, "agent_message_chunk", "Going on after a long compaction.", "m1");
      return reply({ stopReason: "end_turn" });
    }
    // A compaction whose end is never said, the prompt ending with it open (`~compacthang`); a prompt that runs until a
    // file exists (`~waitfor <file>`); a compaction that fails, the prompt running on after it until a file exists
    // (`~compactfailwait <file>`) — each a session/cancel meanwhile ends cancelled (TG2-D56).
    if (/~compacthang\b/i.test(text)) {
      compacting(sessionId, "u_hang", raw, false).start();
      say(sessionId, "agent_message_chunk", "Left mid-compaction.", "m1");
      return reply({ stopReason: "end_turn" });
    }
    const waitFor = /~(waitfor|compactfailwait) (\S+)/i.exec(text);
    if (waitFor) {
      if (waitFor[1].toLowerCase() === "compactfailwait") {
        const failing = compacting(sessionId, "u_fw", raw, false);
        failing.start();
        failing.end({ error: "Conversation too long to compact." });
        say(sessionId, "agent_message_chunk", "Going on uncompacted.", "m0");
      }
      s.hung = m.id;
      while (!existsSync(waitFor[2]) && s.hung === m.id) await new Promise((r) => setTimeout(r, 20));
      if (s.hung !== m.id) return;
      s.hung = null;
      say(sessionId, "agent_message_chunk", "Waited.", "m1");
      return reply({ stopReason: "end_turn" });
    }
    // A sub-agent of Claude's own compacting its context mid-turn, on its own session (TG2-D56: the turn's agent
    // compacted nothing); then the turn's closing words.
    if (/~subcompact\b/i.test(text) && claude && clientCaps.subagents) {
      notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: "task_c", name: "Read it all", task: "Read every file", capabilities: {} });
      const sub = compacting("task_c", "u_sub", () => {}, false);
      sub.start();
      sub.end({ pre: 150000, post: 20000, ms: 30000, summary: "Kept: the sub-agent's reading." });
      notify(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: "task_c", state: "completed" });
      say(sessionId, "agent_message_chunk", "Its helper is done.", "m1");
      return reply({ stopReason: "end_turn" });
    }
    // An image read, and an MCP server's screenshots, as claude-agent-acp reports them (HarnessV4_Tasks U9): each file's
    // bytes an image block, wrapped as the call's content. `~picture a.png` reads one; `~pictures a.png b.png …` is one
    // screenshot call handing them all, after its words.
    const pictured = /~(pictures?) ((?:\S+\.\w+ ?)+)/i.exec(text);
    if (pictured) {
      const many = pictured[1].toLowerCase() === "pictures";
      const names = pictured[2].trim().split(/\s+/);
      const blocks = names.map((n) => ({ type: "content", content: { type: "image", data: readFileSync(`${s.cwd}/${n}`).toString("base64"), mimeType: "image/png" } }));
      const tool = many ? "mcp__browser__take_screenshot" : "Read";
      const file = `${s.cwd}/${names[0]}`;
      say(sessionId, "agent_message_chunk", many ? "Taking screenshots." : "Looking at the picture.", "m1");
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "p_1", title: many ? "take_screenshot" : "Read File", kind: many ? "other" : "read", status: "pending", rawInput: {}, ...named(tool) });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "p_1", title: many ? "take_screenshot (MCP)" : `Read ${file}`, rawInput: many ? {} : { file_path: file }, ...(many ? {} : { locations: [{ path: file }] }), ...named(tool) });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "p_1", status: "completed", content: many ? [{ type: "content", content: { type: "text", text: `Took ${names.length} screenshots.` } }, ...blocks] : blocks, ...named(tool) });
      say(sessionId, "agent_message_chunk", "Seen.", "m2");
      return reply({ stopReason: "end_turn" });
    }
    // A command that runs a while, its model call's words before it (HarnessV4_Tasks U4): what the page shows while it
    // runs. `~slowtool think`: a thought before it in place of the words.
    if (/~slowtool\b/i.test(text)) {
      const words = "Running the tests now — this takes a while.";
      if (/~slowtool think\b/i.test(text)) say(sessionId, "agent_thought_chunk", "The tests take a while; run them once.", "m1");
      else {
        say(sessionId, "agent_message_chunk", words, "m1");
        asst("m1", [{ type: "text", text: words }]);
      }
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "st_b1", title: "Terminal", kind: "execute", status: "pending", rawInput: {}, ...named("Bash") });
      asst("m1", [{ type: "tool_use", id: "st_b1", name: "Bash", input: { command: "npm test", description: "Run the tests" } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "st_b1", title: "npm test", rawInput: { command: "npm test" }, ...named("Bash") });
      const gate = process.env.FAKE_ACP_TOOL_GATE;
      if (gate) while (!existsSync(gate)) await new Promise((r) => setTimeout(r, 20));
      else await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_TOOL_MS) || 12000));
      res("st_b1", "all 42 tests passed");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "st_b1", status: "completed", content: [{ type: "content", content: { type: "text", text: "all 42 tests passed" } }], ...named("Bash") });
      say(sessionId, "agent_message_chunk", "All 42 tests passed.", "m2");
      asst("m2", [{ type: "text", text: "All 42 tests passed." }]);
      return reply({ stopReason: "end_turn" });
    }
    if (/~work\b/i.test(text)) {
      const file = `${s.cwd}/README.md`;
      // The SDK's own start, which Filament's list leaves out: the adapter sends it to a client that asks for all.
      raw({ type: "system", subtype: "init", model: "haiku" });
      say(sessionId, "agent_thought_chunk", "Plan first.", "m1");
      say(sessionId, "agent_message_chunk", "Reading the readme.", "m1");
      asst("m1", [{ type: "text", text: "Reading the readme." }]);
      notify(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read the readme", priority: "high", status: "in_progress" }, { content: "Edit it", priority: "medium", status: "pending" }] });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "w_r1", title: "Read File", kind: "read", status: "pending", rawInput: {}, ...named("Read") });
      asst("m1", [{ type: "tool_use", id: "w_r1", name: "Read", input: { file_path: file } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_r1", title: `Read ${file}`, rawInput: { file_path: file }, locations: [{ path: file }], ...named("Read") });
      const before = readFileSync(file, "utf8");
      res("w_r1", before);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_r1", status: "completed", content: [{ type: "content", content: { type: "text", text: "```\n" + before + "```" } }], ...named("Read") });
      say(sessionId, "agent_message_chunk", "Editing it.", "m2");
      asst("m2", [{ type: "text", text: "Editing it." }]);
      notify(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read the readme", priority: "high", status: "completed" }, { content: "Edit it", priority: "medium", status: "in_progress" }] });
      const after = before + "edited by the agent\n";
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "w_e1", title: "Edit", kind: "edit", status: "pending", rawInput: {}, ...named("Edit") });
      asst("m2", [{ type: "tool_use", id: "w_e1", name: "Edit", input: { file_path: file, old_string: before, new_string: after } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_e1", title: `Edit ${file}`, rawInput: { file_path: file, old_string: before, new_string: after }, locations: [{ path: file }], ...named("Edit") });
      writeFileSync(file, after);
      res("w_e1", `The file ${file} has been updated.`);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_e1", status: "completed", content: [{ type: "diff", path: file, oldText: before, newText: after }], ...named("Edit") });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "w_b1", title: "Terminal", kind: "execute", status: "pending", rawInput: {}, content: [{ type: "terminal", terminalId: "term1" }], ...named("Bash", { terminal_info: { terminal_id: "term1" } }) });
      asst("m3", [{ type: "tool_use", id: "w_b1", name: "Bash", input: { command: "git status --short", description: "See what changed" } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_b1", title: "git status --short", rawInput: { command: "git status --short" }, ...named("Bash") });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_b1", _meta: { terminal_output: { terminal_id: "term1", data: " M README.md\n" } } });
      res("w_b1", " M README.md");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w_b1", status: "completed", ...named("Bash", { terminal_exit: { terminal_id: "term1", exit_code: 0, signal: null } }) });
      if (claude && clientCaps.subagents) {
        asst("m4", [{ type: "tool_use", id: "w_task", name: "Task", input: { description: "Look for TODOs", prompt: "Find the TODOs in src", subagent_type: "Explore" } }]);
        notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: "task_1", name: "Look for TODOs", task: "Find the TODOs in src", capabilities: {} });
        const child = { claudeCode: { toolName: "Grep", parentToolUseId: "w_task" } };
        notify("task_1", { sessionUpdate: "tool_call", toolCallId: "w_g1", title: "grep", kind: "search", status: "pending", rawInput: {}, _meta: child });
        asst("c1", [{ type: "tool_use", id: "w_g1", name: "Grep", input: { pattern: "TODO", path: "src" } }], "w_task");
        notify("task_1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Searching." }, messageId: "c1" });
        res("w_g1", "src/a.js:1: // TODO one", "w_task");
        notify("task_1", { sessionUpdate: "tool_call_update", toolCallId: "w_g1", status: "completed", content: [{ type: "content", content: { type: "text", text: "src/a.js:1: // TODO one" } }], _meta: child });
        notify("task_1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Found one TODO in src/a.js." }, messageId: "c2" });
        notify("task_1", { sessionUpdate: "plan", entries: [{ content: "Search src", priority: "high", status: "completed" }] });
        notify(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: "task_1", state: "completed" });
        res("w_task", "Found one TODO in src/a.js.");
      }
      say(sessionId, "agent_message_chunk", "Done: README.md edited.", "m5");
      asst("m5", [{ type: "text", text: "Done: README.md edited." }]);
      raw({ type: "result", subtype: "success", num_turns: 5 });
      // `~refuse` beside it: the work done, then the provider's filter refuses the turn, as Claude's adapter ends one.
      return reply({ stopReason: /~refuse\b/i.test(text) ? "refusal" : "end_turn" });
    }
    // A sub-agent's own sub-agent, as Claude's adapter announces one: on the session of the sub-agent that launched it,
    // its calls on its own session.
    if (/~nested\b/i.test(text) && claude && clientCaps.subagents) {
      const readme = `${s.cwd}/README.md`;
      say(sessionId, "agent_message_chunk", "Delegating.", "n1");
      asst("n1", [{ type: "tool_use", id: "n_task", name: "Task", input: { description: "Outer", prompt: "Look around", subagent_type: "general-purpose" } }]);
      notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: "task_o", name: "Outer", task: "Look around", capabilities: {} });
      asst("o1", [{ type: "tool_use", id: "n_task2", name: "Task", input: { description: "Inner", prompt: "Read the readme", subagent_type: "Explore" } }], "n_task");
      notify("task_o", { sessionUpdate: "subagent_spawned", subagentSessionId: "task_i", name: "Inner", task: "Read the readme", capabilities: {} });
      const inner = { claudeCode: { toolName: "Read", parentToolUseId: "n_task2" } };
      notify("task_i", { sessionUpdate: "tool_call", toolCallId: "n_r1", title: "Read File", kind: "read", status: "pending", rawInput: {}, _meta: inner });
      asst("i1", [{ type: "tool_use", id: "n_r1", name: "Read", input: { file_path: readme } }], "n_task2");
      notify("task_i", { sessionUpdate: "tool_call_update", toolCallId: "n_r1", title: `Read ${readme}`, rawInput: { file_path: readme }, _meta: inner });
      res("n_r1", "hello agent", "n_task2");
      notify("task_i", { sessionUpdate: "tool_call_update", toolCallId: "n_r1", status: "completed", content: [{ type: "content", content: { type: "text", text: "hello agent" } }], _meta: inner });
      notify("task_o", { sessionUpdate: "subagent_state_update", subagentSessionId: "task_i", state: "completed" });
      res("n_task2", "It says hello.", "n_task");
      notify(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: "task_o", state: "completed" });
      res("n_task", "The readme says hello.");
      say(sessionId, "agent_message_chunk", "Nested done.", "n2");
      asst("n2", [{ type: "text", text: "Nested done." }]);
      raw({ type: "result", subtype: "success", num_turns: 2 });
      return reply({ stopReason: "end_turn" });
    }
    // `~deepnest <depth> [<others>]`: a chain of sub-agents `<depth>` deep (`deep_1` launched on the session, each next
    // on the one before), the innermost reading the readme on its own session; `<others>` sub-agents of another
    // session's are announced after the first launch, as a process that serves other chats announces theirs meanwhile.
    const deepNest = claude && clientCaps.subagents ? /~deepnest\s+(\d+)(?:[ \t]+(\d+))?/i.exec(text) : null;
    if (deepNest) {
      const depth = Math.max(1, Number(deepNest[1]));
      const level = (/** @type {number} */ i) => `deep_${i}`;
      const readme = `${s.cwd}/README.md`;
      say(sessionId, "agent_message_chunk", "Delegating deep.", "d1");
      asst("d1", [{ type: "tool_use", id: "d_task", name: "Task", input: { description: "Level 1", prompt: "Go down", subagent_type: "general-purpose" } }]);
      notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: level(1), name: "Level 1", task: "Go down", capabilities: {} });
      for (let i = 0; i < Number(deepNest[2] || 0); i++) notify(`${sessionId}-other`, { sessionUpdate: "subagent_spawned", subagentSessionId: `other_${i}`, name: "Other", task: "Elsewhere", capabilities: {} });
      for (let i = 2; i <= depth; i++) notify(level(i - 1), { sessionUpdate: "subagent_spawned", subagentSessionId: level(i), name: `Level ${i}`, task: "Go down", capabilities: {} });
      const inner = { claudeCode: { toolName: "Read" } };
      notify(level(depth), { sessionUpdate: "tool_call", toolCallId: "d_r1", title: `Read ${readme}`, kind: "read", status: "pending", rawInput: { file_path: readme }, _meta: inner });
      notify(level(depth), { sessionUpdate: "tool_call_update", toolCallId: "d_r1", status: "completed", content: [{ type: "content", content: { type: "text", text: "hello agent" } }], _meta: inner });
      for (let i = depth; i > 1; i--) notify(level(i - 1), { sessionUpdate: "subagent_state_update", subagentSessionId: level(i), state: "completed" });
      notify(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: level(1), state: "completed" });
      res("d_task", "The readme says hello.");
      say(sessionId, "agent_message_chunk", "Deep done.", "d2");
      asst("d2", [{ type: "text", text: "Deep done." }]);
      raw({ type: "result", subtype: "success", num_turns: 2 });
      return reply({ stopReason: "end_turn" });
    }
    // A sub-agent as claude-agent-acp 0.93 says one to a client that declares `subagents` (ACP's sub-agents RFD, seen
    // live 10-17): announced on its parent with `subagent_update` — its `sessionId` the child's, its task's id; its
    // title the agent's type; `cancel` granted — the prompt as the child's first `session_message`, its work on its own
    // session, and its end on the parent: idle, with why. `~rfdsub-bg`: launched in the background, the turn ends
    // while it works on, until a session/cancel of its own session stops it (HarnessV4_Tasks E6).
    if (/~rfdsub(-bg)?\b/i.test(text) && claude && clientCaps.subagents) {
      const bg = /~rfdsub-bg\b/i.test(text);
      const sys = (subtype, more = {}) => raw({ type: "system", subtype, ...more });
      const kid = "a7f00d";
      const launch = { description: "Look for TODOs", prompt: "Find the TODOs in src", subagent_type: "Explore", ...(bg ? { run_in_background: true } : {}) };
      sys("status", { status: "requesting" });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "r_task", title: "Task", kind: "think", status: "pending", rawInput: {}, ...named("Agent") });
      asst("r1", [{ type: "tool_use", id: "r_task", name: "Agent", input: launch }]);
      sys("task_started", { task_id: kid, task_type: "local_agent", is_backgrounded: bg, tool_use_id: "r_task", description: launch.description, subagent_type: "Explore" });
      notify(sessionId, { sessionUpdate: "subagent_update", sessionId: kid, title: "Explore", description: launch.description, capabilities: { cancel: {} }, state: { state: "running" } });
      notify(kid, { sessionUpdate: "session_message", messageId: "r_task", senderSessionId: sessionId, recipientSessionId: kid, content: [{ type: "text", text: launch.prompt }] });
      const child = { claudeCode: { toolName: "Grep", parentToolUseId: "r_task" } };
      notify(kid, { sessionUpdate: "tool_call", toolCallId: "r_g1", title: "grep", kind: "search", status: "pending", rawInput: {}, _meta: child });
      asst("rc1", [{ type: "text", text: "Searching." }, { type: "tool_use", id: "r_g1", name: "Grep", input: { pattern: "TODO", path: "src" } }], "r_task");
      notify(kid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Searching." }, messageId: "rc1" });
      res("r_g1", "src/a.js:1: // TODO one", "r_task");
      notify(kid, { sessionUpdate: "tool_call_update", toolCallId: "r_g1", status: "completed", content: [{ type: "content", content: { type: "text", text: "src/a.js:1: // TODO one" } }], _meta: child });
      if (bg) {
        const launched = "Async agent launched successfully. (This tool result is internal metadata; never quote it.)";
        raw({ type: "user", parent_tool_use_id: null, tool_use_result: { isAsync: true, status: "async_launched", agentId: kid, description: launch.description, prompt: launch.prompt }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "r_task", content: [{ type: "text", text: launched }] }] } });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "r_task", status: "completed", content: [{ type: "content", content: { type: "text", text: launched } }], ...named("Agent") });
        say(sessionId, "agent_message_chunk", "It works in the background.", "r2");
        asst("r2", [{ type: "text", text: "It works in the background." }]);
        raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" } });
        s.bgChild = {
          kid,
          // As the adapter stops one (seen live 10-17): its task killed, the sub-agent idle and cancelled, its end.
          stop: () => {
            sys("task_updated", { task_id: kid, patch: { status: "killed" } });
            notify(sessionId, { sessionUpdate: "subagent_update", sessionId: kid, state: { state: "idle", stopReason: "cancelled" } });
            sys("task_notification", { task_id: kid, tool_use_id: "r_task", status: "stopped", output_file: "", summary: "" });
          },
        };
        return reply({ stopReason: "end_turn" });
      }
      notify(kid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Found one TODO in src/a.js." }, messageId: "rc2" });
      asst("rc2", [{ type: "text", text: "Found one TODO in src/a.js." }], "r_task");
      sys("task_updated", { task_id: kid, patch: { status: "completed" } });
      notify(sessionId, { sessionUpdate: "subagent_update", sessionId: kid, state: { state: "idle", stopReason: "end_turn" } });
      res("r_task", "Found one TODO in src/a.js.");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "r_task", status: "completed", content: [{ type: "content", content: { type: "text", text: "Found one TODO in src/a.js." } }], ...named("Agent") });
      say(sessionId, "agent_message_chunk", "Done: one TODO.", "r3");
      asst("r3", [{ type: "text", text: "Done: one TODO." }]);
      raw({ type: "result", subtype: "success", num_turns: 2 });
      return reply({ stopReason: "end_turn" });
    }
    // A call Claude's adapter surfaces before its own message comes, as it does when a permission request comes first
    // (its `ensureToolCallEmitted`): whole, and pending.
    if (/~early\b/i.test(text) && claude) {
      say(sessionId, "agent_message_chunk", "Looking.", "e1");
      asst("e1", [{ type: "text", text: "Looking." }]);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "e_b1", title: "`git log -1`", kind: "execute", status: "pending", rawInput: { command: "git log -1" }, ...named("Bash") });
      asst("e2", [{ type: "tool_use", id: "e_b1", name: "Bash", input: { command: "git log -1" } }]);
      res("e_b1", "commit abc");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "e_b1", status: "completed", ...named("Bash") });
      say(sessionId, "agent_message_chunk", "One commit.", "e3");
      asst("e3", [{ type: "text", text: "One commit." }]);
      raw({ type: "result", subtype: "success", num_turns: 3 });
      return reply({ stopReason: "end_turn" });
    }
    // `~hooked`: Claude's turn POSTs the HTTP hooks its session's settings give (`settings.hooks`, the hook door), each
    // event's payload as Claude Code posts it — the prompt's, before and after one Bash call, the turn's end — and
    // FAKE_ACP_CALLS records each answer (`hook`: its event, status and body; `url: null` where the settings give none).
    // `~hooked mcp__<server>__<tool>` (or `WebFetch`, `WebSearch`, `PowerShell`) names that tool in the hooks before and
    // after the call in place of Bash.
    if (/~hooked\b/i.test(text) && claude) {
      const hookedTool = /~hooked\s+(mcp__\S+|WebFetch|WebSearch|PowerShell)/i.exec(text)?.[1] || "Bash";
      /** @param {string} event @param {any} payload */
      const hook = async (event, payload) => {
        const url = s.hooks?.[event]?.[0]?.hooks?.[0]?.url;
        if (!url) return call("hook", sessionId, { event, url: null });
        try {
          const r = await postJson(url, JSON.stringify({ session_id: sessionId, hook_event_name: event, cwd: s.cwd, ...payload }));
          call("hook", sessionId, { event, status: r.status, answer: r.text });
        } catch (e) {
          call("hook", sessionId, { event, error: String(e?.message || e) });
        }
      };
      await hook("UserPromptSubmit", { prompt: text });
      await hook("PreToolUse", { tool_name: hookedTool, tool_input: { command: "echo hi" }, tool_use_id: "hk_b1" });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "hk_b1", title: "`echo hi`", kind: "execute", status: "pending", rawInput: { command: "echo hi" }, ...named("Bash") });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "hk_b1", status: "completed", ...named("Bash") });
      await hook("PostToolUse", { tool_name: hookedTool, tool_input: { command: "echo hi" }, tool_response: { stdout: "hi" }, tool_use_id: "hk_b1" });
      say(sessionId, "agent_message_chunk", "Hooked.", "hk1");
      await hook("Stop", { stop_hook_active: false });
      raw({ type: "result", subtype: "success", num_turns: 2 });
      return reply({ stopReason: "end_turn" });
    }
    // `~readcompact`: Claude reads the readme, compacts its own context, and answers — the turn's work up to the
    // compaction is in its summary, and Filament's copy keeps the rest.
    if (/~readcompact\b/i.test(text) && claude) {
      say(sessionId, "agent_message_chunk", "Reading.", "rc1");
      asst("rc1", [{ type: "text", text: "Reading." }]);
      const file = join(s.cwd, "README.md");
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "rc_r1", title: "Read README.md", kind: "read", status: "pending", rawInput: { file_path: file }, ...named("Read") });
      asst("rc2", [{ type: "tool_use", id: "rc_r1", name: "Read", input: { file_path: file } }]);
      res("rc_r1", "hello agent");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "rc_r1", status: "completed", ...named("Read") });
      const auto = compacting(sessionId, "u_rc", raw, false);
      auto.start();
      auto.end({ pre: 180000, post: 31000, ms: 42000, summary: "Kept: the readme, read." });
      say(sessionId, "agent_message_chunk", "Going on.", "rc3");
      asst("rc3", [{ type: "text", text: "Going on." }]);
      raw({ type: "result", subtype: "success", num_turns: 2 });
      return reply({ stopReason: "end_turn" });
    }
    // A sub-agent launched in the background, as Claude Code 2.x runs one through claude-agent-acp 0.76.0: its Agent
    // call comes back at once, the sub-agent works on, and its task ends during Claude's last model call; the prompt
    // settles at Claude's own answer, and its answer to the task comes in a cycle of its own after that.
    if (/~thinking\b/i.test(text) && claude) {
      const sys = (subtype, more = {}) => raw({ type: "system", subtype, ...more });
      sys("session_state_changed", { state: "running" });
      sys("status", { status: "requesting" });
      for (const n of [40, 90, 150, 260, 400, 520, 640, 900, 2000, 30]) sys("thinking_tokens", { estimated_tokens: n, estimated_tokens_delta: 1 });
      sys("task_started", { task_id: "hk", description: "housekeeping", task_type: "local_bash", ambient: true, skip_transcript: true });
      sys("task_started", { task_id: "sh1", tool_use_id: "t_bash", description: "npm test", task_type: "local_bash", is_backgrounded: true });
      sys("task_started", { task_id: "ag1", tool_use_id: "t_agent", description: "Find hello", task_type: "local_agent", subagent_type: "Explore", is_backgrounded: false });
      sys("task_progress", { task_id: "ag1", tool_use_id: "t_agent", description: "Find hello", usage: { total_tokens: 1200, tool_uses: 3, duration_ms: 4000 }, last_tool_name: "Grep", summary: "Searching for hello" });
      sys("task_updated", { task_id: "ag1", patch: { status: "completed", end_time: 1 } });
      const readme = join(s.cwd, "README.md");
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "th_r1", title: "Read File", kind: "read", status: "pending", rawInput: {}, ...named("Read") });
      asst("th0", [{ type: "tool_use", id: "th_r1", name: "Read", input: { file_path: readme } }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "th_r1", title: `Read ${readme}`, rawInput: { file_path: readme }, locations: [{ path: readme }], ...named("Read") });
      sys("thinking_tokens", { estimated_tokens: 777, estimated_tokens_delta: 1 });
      res("th_r1", "hello agent\n");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "th_r1", status: "completed", content: [], ...named("Read") });
      say(sessionId, "agent_message_chunk", "Thought it through.", "th1");
      asst("th1", [{ type: "text", text: "Thought it through." }]);
      raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" } });
      sys("session_state_changed", { state: "idle" });
      reply({ stopReason: "end_turn" });
      const gate = process.env.FAKE_ACP_WAKE_GATE;
      void (async () => {
        if (gate) while (!existsSync(join(gate, "sh1"))) await new Promise((r) => setTimeout(r, 20));
        sys("thinking_tokens", { estimated_tokens: 4321, estimated_tokens_delta: 1 });
        sys("task_notification", { task_id: "sh1", tool_use_id: "t_bash", status: "completed", output_file: "", summary: "npm test passed" });
      })();
      return;
    }
    if (/~background\b/i.test(text) && claude) {
      const sys = (subtype, more = {}) => raw({ type: "system", subtype, ...more });
      const launch = { description: "Find hello", prompt: "Find the files that say hello", subagent_type: "Explore" };
      const launched = "Async agent launched successfully. (This tool result is internal metadata; never quote it.)";
      const child = { claudeCode: { toolName: "Grep", parentToolUseId: "b_task" } };
      sys("session_state_changed", { state: "running" });
      sys("status", { status: "requesting" });
      say(sessionId, "agent_message_chunk", "Launching a sub-agent.", "b1");
      asst("b1", [{ type: "text", text: "Launching a sub-agent." }]);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "b_task", title: "Task", kind: "think", status: "pending", rawInput: {}, ...named("Agent") });
      // FAKE_ACP_BG_PAUSE_MS: the launch takes that long, as a real one takes a moment: words handed over as the call
      // begins reach Claude while its prompt runs.
      if (Number(process.env.FAKE_ACP_BG_PAUSE_MS) > 0) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_BG_PAUSE_MS)));
      asst("b1", [{ type: "tool_use", id: "b_task", name: "Agent", input: launch }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "b_task", title: launch.description, rawInput: launch, ...named("Agent") });
      raw({ type: "user", parent_tool_use_id: null, tool_use_result: { isAsync: true, status: "async_launched", agentId: "a1", description: launch.description, prompt: launch.prompt }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "b_task", content: [{ type: "text", text: launched }] }] } });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "b_task", status: "completed", content: [{ type: "content", content: { type: "text", text: launched } }], ...named("Agent") });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "b_g1", title: "grep", kind: "search", status: "pending", rawInput: {}, _meta: child });
      asst("c1", [{ type: "tool_use", id: "b_g1", name: "Grep", input: { pattern: "hello" } }], "b_task");
      res("b_g1", "README.md", "b_task");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "b_g1", status: "completed", content: [{ type: "content", content: { type: "text", text: "README.md" } }], _meta: child });
      sys("status", { status: "requesting" });
      asst("c2", [{ type: "text", text: "README.md says hello." }], "b_task");
      sys("task_notification", { task_id: "a1", tool_use_id: "b_task", status: "completed", output_file: "", summary: "README.md says hello." });
      say(sessionId, "agent_message_chunk", "It runs in the background; I will answer when it reports.", "b2");
      asst("b2", [{ type: "text", text: "It runs in the background; I will answer when it reports." }]);
      // `~background-spent`: the turn's cycle and Claude's answer to the task each say what they spent, in their results,
      // the prompt's answer the turn's cycle's alone, as Claude's adapter answers it; `-spentfail`: so, the turn's cycle
      // ending in an error and its prompt held, as Claude's adapter holds a turn whose sub-agent runs, until Claude's
      // answer has ended — then the prompt fails; `-fold`: Claude's answer reads a file until a prompt is sent to the
      // session, which Claude Code adds to the running cycle — the prompt's echo, `heard:<words>`, and the cycle's result
      // naming the prompt, whose answer says what the cycle spent, as Claude's adapter counts a cycle that answered one;
      // `-foldfail`: so, the cycle ending in an error, which fails the prompt.
      const spent = /~background-(spent|spentfail|fold|foldfail)\b/i.exec(text)?.[1].toLowerCase();
      const cycleSpent = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 };
      const answerSpent = { input_tokens: 300, output_tokens: 30, cache_read_input_tokens: 2000, cache_creation_input_tokens: 50 };
      const asAcp = (u) => ({ inputTokens: u.input_tokens, outputTokens: u.output_tokens, cachedReadTokens: u.cache_read_input_tokens, cachedWriteTokens: u.cache_creation_input_tokens, totalTokens: u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens });
      const failed = spent === "spentfail" ? { subtype: "error_during_execution", is_error: true, errors: ["the model's server failed mid-turn"] } : {};
      raw({ type: "result", subtype: "success", num_turns: 2, origin: { kind: "human" }, ...failed, ...(spent ? { usage: cycleSpent } : {}) });
      sys("session_state_changed", { state: "idle" });
      if (spent !== "spentfail") reply({ stopReason: "end_turn", ...(spent ? { usage: asAcp(cycleSpent) } : {}) });
      // Claude's answer to the task, in a cycle of its own. `~background-idle`: Claude never begins one; `-slow`: its
      // model call takes 4 s to say a word; `-stuck`: it reads a file and is heard from no more. With `~holds <n>`, it
      // begins by saying its context holds n tokens.
      const late = /~background-(idle|slow|stuck)\b/i.exec(text)?.[1].toLowerCase();
      if (late === "idle") return;
      const holding = /~holds (\d+)/i.exec(text);
      setTimeout(() => {
        sys("session_state_changed", { state: "running" });
        if (holding) notify(sessionId, { sessionUpdate: "usage_update", used: Number(holding[1]), size: 200000 });
        sys("status", { status: "requesting" });
        if (late === "stuck" || spent?.startsWith("fold")) {
          notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "b_r1", title: "Read README.md", kind: "read", status: "pending", rawInput: { file_path: "README.md" }, ...named("Read") });
          asst("b3", [{ type: "tool_use", id: "b_r1", name: "Read", input: { file_path: "README.md" } }]);
          if (spent?.startsWith("fold")) {
            s.queueing = [];
            s.onQueued = () => {
              const [p] = s.queueing?.splice(0) || [];
              if (!p) return;
              s.queueing = null;
              s.onQueued = null;
              res("b_r1", "hello agent");
              notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "b_r1", status: "completed", ...named("Read") });
              raw({ type: "user", parent_tool_use_id: null, isReplay: true, uuid: "u_fold", message: { role: "user", content: [{ type: "text", text: p.words }] } });
              sys("status", { status: "requesting" });
              say(sessionId, "agent_message_chunk", `heard:${p.words}`, "b4");
              asst("b4", [{ type: "text", text: `heard:${p.words}` }]);
              const broke = spent === "foldfail" ? { subtype: "error_during_execution", is_error: true, errors: ["the model's server failed mid-turn"] } : {};
              raw({ type: "result", subtype: "success", num_turns: 2, origin: { kind: "task-notification" }, user_message_uuids: ["u_fold"], usage: answerSpent, ...broke });
              if (spent === "foldfail") write({ jsonrpc: "2.0", id: p.id, error: { code: -32603, message: "Internal error: the model's server failed mid-turn", data: { errorKind: "server_error" } } });
              else write({ jsonrpc: "2.0", id: p.id, result: { stopReason: "end_turn", usage: asAcp(answerSpent) } });
              sys("session_state_changed", { state: "idle" });
            };
            return;
          }
          res("b_r1", "hello agent");
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "b_r1", status: "completed", ...named("Read") });
          return;
        }
        const answer = () => {
          say(sessionId, "agent_message_chunk", "The sub-agent found it: README.md says hello.", "b3");
          asst("b3", [{ type: "text", text: "The sub-agent found it: README.md says hello." }]);
          raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "task-notification" }, ...(spent ? { usage: answerSpent } : {}) });
          sys("session_state_changed", { state: "idle" });
          if (spent === "spentfail") write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: the model's server failed mid-turn", data: { errorKind: "server_error" } } });
        };
        if (late === "slow") setTimeout(answer, 4000);
        else answer();
      }, 300);
      return;
    }
    // Words the agent says once its turn has settled, in no cycle (AC3-9): a chunk after the turn's result, then a
    // title, once `opened` lets them come.
    if (/~trail\b/i.test(text)) {
      raw({ type: "system", subtype: "status", status: "requesting" });
      say(sessionId, "agent_message_chunk", "Done.", "tr1");
      asst("tr1", [{ type: "text", text: "Done." }]);
      raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" } });
      reply({ stopReason: "end_turn" });
      opened(sessionId, () => {
        say(sessionId, "agent_message_chunk", "One more thing.", "tr2");
        notify(sessionId, { sessionUpdate: "session_info_update", title: "Trail said" });
      });
      return;
    }
    // `~trail`'s words, many of them: the first, 2,100 more after it, then the title.
    if (/~trailmany\b/i.test(text)) {
      raw({ type: "system", subtype: "status", status: "requesting" });
      say(sessionId, "agent_message_chunk", "Done.", "tm1");
      asst("tm1", [{ type: "text", text: "Done." }]);
      raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" } });
      reply({ stopReason: "end_turn" });
      opened(sessionId, () => {
        say(sessionId, "agent_message_chunk", "First of many.", "tm2");
        for (let i = 0; i < 2100; i++) say(sessionId, "agent_message_chunk", " more", "tm2");
        notify(sessionId, { sessionUpdate: "session_info_update", title: "Trail many said" });
      });
      return;
    }
    // A cycle Claude ends idle with no result (claude-agent-acp's issue #825: a model stream dropped mid-turn): its
    // model call, a word, the session gone idle — idle is the adapter's "authoritative turn-over signal".
    if (/~noresult\b/i.test(text)) {
      raw({ type: "system", subtype: "session_state_changed", state: "running" });
      raw({ type: "system", subtype: "status", status: "requesting" });
      say(sessionId, "agent_message_chunk", "Cut off", "nr1");
      raw({ type: "system", subtype: "session_state_changed", state: "idle" });
      reply({ stopReason: "end_turn" });
      return;
    }
    // A task launched in the background that ends after the turn (AC3-9), as Claude Code 2.x runs one through
    // claude-agent-acp 0.76.0: the turn settles at once; the task's end comes between turns, and Claude goes on by
    // itself in a cycle no prompt began — its model call, a thought, its words, its result (`origin:
    // task-notification`), the context's size, idle — FAKE_ACP_WAKE_MS after the turn (300 by default).
    // `~wake-two`: two tasks end before it; `~wake-perm`: the cycle asks to run `npm test` first (a title says it
    // asked) and says what it was told; `~wake-stuck`: it reads a file and is heard from no more; `~wake-twice`: a
    // second task ends right after the first cycle, and a second cycle answers it; `~wake-heels`: so, the first
    // cycle's thought first, and once `opened` lets them come, the rest of it, the second task's end and the whole
    // second cycle in one write, which Filament reads in one go; `~wake-heelsperm`: so, the second cycle asking to run
    // `npm test` as `~wake-perm`'s does, going on once answered; `~wake-quiet`: so, the first cycle saying nothing
    // after its result, and a title once both are said; `~wake-sub`: what goes on after the turn is the
    // background sub-agent's alone; `~wake-child`: the cycle's one piece of work is its sub-agent's, on the sub-agent's
    // own session, and a title once the cycle's result came; `~wake-mix`: a housekeeping task ends first, and a second
    // task while the cycle's first model call fails and is tried again; `~wake-late`: a title after the cycle, once
    // `opened` lets it come; `~wake-write`: the turn launches a sub-agent on a session of its own, and the cycle first
    // has its client write a file for its session and one for the sub-agent's, and run `echo between`, saying how
    // each went in its words and its title; `~wake-fold`: the cycle reads a file until a prompt is sent to its session,
    // which Claude Code adds to the running cycle (HarnessV3-FailurePoints §7.2) — the prompt's echo, `heard:<words>`,
    // the cycle's result naming it, and the prompt's answer, in one write; `~wake-foldtwice`: so, the second task's
    // end and a second cycle answering it in the same write; `~wake-foldlate`: so, the prompt's answer held back, and of
    // the second cycle only its start in that write — its rest and the answer once `opened` lets them come, then each
    // prompt queued meanwhile run next, as `~wake-next`'s; `~wake-next`: the cycle ends first (`read it`, its result),
    // and the prompt runs next, a cycle of its own — its echo, `next:<words>`, its result, and its answer, which ends
    // at the output limit (`max_tokens`); `~wake-nextfail`: so, that cycle ending in an error, which fails the prompt;
    // `~wake-peer`: no task ends — a message from another session begins the cycle, its result's origin a peer's.
    // `~wake-task`: as `~wake`, its task said started in the background as the turn launches it (`task_started`).
    // `~wake-monitor`: so, the task Claude's Monitor, a shell it watches in the background (`local_bash`).
    // `~wake-monitorlate`: so, its end said first as its status (`task_updated`, completed) and its notification 50 ms
    // after, in another write; where FAKE_ACP_WAKE_GATE names a folder, once a file `t1` is in it.
    // `~wake-monitornoend`: so, its end said as its status alone — no notification, no cycle of Claude's.
    // `~wake-subperm`: no task ends — the background sub-agent asks to run `npm test` on its parent's session, with no
    // cycle of Claude's running, and the session's title says what it was told.
    // `~wake-compact`: Claude compacts its own context as its cycle begins, as its adapter says it (`compacting`).
    const wake = /~wake(?:-(two|perm|stuck|twice|heelsperm|heels|quiet|subperm|sub|child|mix|late|write|foldtwice|foldlate|fold|next|nextfail|peer|task|monitorlate|monitornoend|monitor|compact))?\b/i.exec(text);
    if (wake && claude) {
      const how = (wake[1] || "").toLowerCase();
      const sys = (subtype, more = {}) => raw({ type: "system", subtype, ...more });
      const launch = { description: "Run the tests", prompt: "Run the test suite", subagent_type: "general-purpose" };
      const launched = "Async agent launched successfully. (This tool result is internal metadata; never quote it.)";
      sys("session_state_changed", { state: "running" });
      sys("status", { status: "requesting" });
      say(sessionId, "agent_message_chunk", "Started the tests in the background.", "k1");
      asst("k1", [{ type: "text", text: "Started the tests in the background." }]);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "k_task", title: launch.description, kind: "think", status: "pending", rawInput: launch, ...named("Agent") });
      asst("k1", [{ type: "tool_use", id: "k_task", name: "Agent", input: launch }]);
      if (how === "task") sys("task_started", { task_id: "t1", task_type: "local_agent", is_backgrounded: true, tool_use_id: "k_task", description: launch.description, subagent_type: launch.subagent_type });
      if (how === "monitor" || how === "monitorlate" || how === "monitornoend") sys("task_started", { task_id: "t1", task_type: "local_bash", is_backgrounded: true, tool_use_id: "k_task", description: "npm test" });
      raw({ type: "user", parent_tool_use_id: null, tool_use_result: { isAsync: true, status: "async_launched", agentId: "t1", description: launch.description, prompt: launch.prompt }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "k_task", content: [{ type: "text", text: launched }] }] } });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k_task", status: "completed", content: [{ type: "content", content: { type: "text", text: launched } }], ...named("Agent") });
      if ((how === "child" || how === "write") && clientCaps.subagents) notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: "k_child", name: launch.description, task: launch.prompt, capabilities: {} });
      say(sessionId, "agent_message_chunk", "I will say when they end.", "k2");
      asst("k2", [{ type: "text", text: "I will say when they end." }]);
      raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" } });
      sys("session_state_changed", { state: "idle" });
      reply({ stopReason: "end_turn" });
      const ended = (id, summary, more = {}) => sys("task_notification", { task_id: id, tool_use_id: "k_task", status: "completed", output_file: "", summary, ...more });
      /** One cycle of Claude's own. @param {number} n @param {string} words */
      const cycle = async (n, words) => {
        // The words come in the model call's message, or in the next call's after a command ran.
        let msg = `kw${n}`;
        sys("session_state_changed", { state: "running" });
        sys("status", { status: "requesting" });
        if (how === "mix" && n === 1) {
          sys("api_retry", { attempt: 1, max_retries: 10, retry_delay_ms: 500, error_status: 529, error: "overloaded" });
          ended("t2", "The linter is clean.");
          sys("status", { status: "requesting" });
        }
        if (how === "child") {
          notify("k_child", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Running the tests again." }, messageId: "kc1" });
          notify("k_child", { sessionUpdate: "tool_call", toolCallId: "k_c1", title: "npm test", kind: "execute", status: "pending", rawInput: { command: "npm test" }, _meta: { claudeCode: { toolName: "Bash", parentToolUseId: "k_task" } } });
          raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "task-notification" } });
          sys("session_state_changed", { state: "idle" });
          return notify(sessionId, { sessionUpdate: "session_info_update", title: "Child done" });
        }
        say(sessionId, "agent_thought_chunk", `Reading report ${n}.`, `kw${n}`);
        if (how === "compact" && n === 1) {
          const own = compacting(sessionId, "u_wc", raw, false);
          own.start();
          own.end({ pre: 180000, post: 31000, ms: 42000, summary: "Kept: the tests run in the background." });
        }
        if (how === "next" || how === "nextfail") {
          notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "k_r1", title: "Read README.md", kind: "read", status: "pending", rawInput: { file_path: "README.md" }, ...named("Read") });
          asst(`kw${n}`, [{ type: "tool_use", id: "k_r1", name: "Read", input: { file_path: "README.md" } }]);
          s.queueing = [];
          s.onQueued = () => {
            const [p] = s.queueing?.splice(0) || [];
            if (!p) return;
            s.queueing = null;
            s.onQueued = null;
            notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k_r1", status: "completed", ...named("Read") });
            res("k_r1", "hello agent\n");
            say(sessionId, "agent_message_chunk", "read it ", "kwn1");
            asst("kwn1", [{ type: "text", text: "read it " }]);
            raw({ type: "result", subtype: "success", num_turns: 2, origin: { kind: "task-notification" }, usage: { input_tokens: 700, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
            sys("session_state_changed", { state: "idle" });
            sys("session_state_changed", { state: "running" });
            raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [{ type: "text", text: p.words }] } });
            sys("status", { status: "requesting" });
            say(sessionId, "agent_message_chunk", `next:${p.words}`, "kwn2");
            asst("kwn2", [{ type: "text", text: `next:${p.words}` }]);
            const broke = how === "nextfail" ? { subtype: "error_during_execution", is_error: true, errors: ["the model's server failed mid-turn"] } : {};
            raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" }, usage: { input_tokens: 50, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ...broke });
            if (how === "nextfail") write({ jsonrpc: "2.0", id: p.id, error: { code: -32603, message: "Internal error: the model's server failed mid-turn", data: { errorKind: "server_error" } } });
            else write({ jsonrpc: "2.0", id: p.id, result: { stopReason: "max_tokens", usage: { inputTokens: 50, outputTokens: 5, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 55 } } });
            sys("session_state_changed", { state: "idle" });
          };
          tickWhile(sessionId, () => !!s.onQueued);
          return;
        }
        if ((how === "fold" || how === "foldtwice" || how === "foldlate") && n === 1) {
          notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "k_r1", title: "Read README.md", kind: "read", status: "pending", rawInput: { file_path: "README.md" }, ...named("Read") });
          asst(`kw${n}`, [{ type: "tool_use", id: "k_r1", name: "Read", input: { file_path: "README.md" } }]);
          s.queueing = [];
          s.onQueued = () => {
            const [p] = s.queueing?.splice(0) || [];
            if (!p) return;
            s.queueing = null;
            s.onQueued = null;
            const folded = () => write({ jsonrpc: "2.0", id: p.id, result: { stopReason: "end_turn", usage: { inputTokens: 700, outputTokens: 30, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 730 } } });
            together(() => {
              notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k_r1", status: "completed", ...named("Read") });
              res("k_r1", "hello agent\n");
              raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [{ type: "text", text: p.words }] } });
              sys("status", { status: "requesting" });
              say(sessionId, "agent_message_chunk", `heard:${p.words}`, "kwf");
              asst("kwf", [{ type: "text", text: `heard:${p.words}` }]);
              raw({ type: "result", subtype: "success", num_turns: 2, origin: { kind: "task-notification" }, usage: { input_tokens: 700, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
              if (how !== "foldlate") folded();
              sys("session_state_changed", { state: "idle" });
              if (how === "fold") return;
              ended("t2", "The build is done.");
              if (how === "foldtwice") return void cycle(2, "The build is done too.");
              sys("session_state_changed", { state: "running" });
              sys("status", { status: "requesting" });
              say(sessionId, "agent_thought_chunk", "Reading report 2.", "kw2");
            });
            if (how !== "foldlate") return;
            // What is queued meanwhile waits for the second cycle, whose rest comes once `opened` lets it, with the
            // folded words' answer; then each queued prompt runs, a cycle of its own.
            s.queueing = [];
            let rest = false;
            tickWhile(sessionId, () => !rest);
            opened(sessionId, () => {
              rest = true;
              const next = s.queueing?.splice(0) || [];
              s.queueing = null;
              together(() => {
                say(sessionId, "agent_message_chunk", "The build is done too.", "kw2");
                asst("kw2", [{ type: "text", text: "The build is done too." }]);
                raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "task-notification" }, total_cost_usd: 0.012, usage: { input_tokens: 902, output_tokens: 42, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 } });
                notify(sessionId, { sessionUpdate: "usage_update", used: 4002, size: 200000, cost: costSoFar(s, 0.012) });
                sys("session_state_changed", { state: "idle" });
                folded();
                for (const q of next) {
                  sys("session_state_changed", { state: "running" });
                  raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [{ type: "text", text: q.words }] } });
                  sys("status", { status: "requesting" });
                  say(sessionId, "agent_message_chunk", `next:${q.words}`, `kwq${q.id}`);
                  asst(`kwq${q.id}`, [{ type: "text", text: `next:${q.words}` }]);
                  raw({ type: "result", subtype: "success", num_turns: 1, origin: { kind: "human" }, usage: { input_tokens: 50, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
                  write({ jsonrpc: "2.0", id: q.id, result: { stopReason: "end_turn", usage: { inputTokens: 50, outputTokens: 5, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 55 } } });
                  sys("session_state_changed", { state: "idle" });
                }
              });
            });
          };
          tickWhile(sessionId, () => !!s.onQueued);
          return;
        }
        if (how === "stuck") {
          notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "k_r1", title: "Read README.md", kind: "read", status: "pending", rawInput: { file_path: "README.md" }, ...named("Read") });
          asst(`kw${n}`, [{ type: "tool_use", id: "k_r1", name: "Read", input: { file_path: "README.md" } }]);
          return;
        }
        if ((how === "perm" && n === 1) || (how === "heelsperm" && n === 2)) {
          const tc = { toolCallId: "k_b1", kind: "execute", title: "npm test", rawInput: { command: "npm test", description: "Run the tests again" } };
          notify(sessionId, { sessionUpdate: "tool_call", ...tc, status: "pending", ...named("Bash") });
          asst(`kw${n}`, [{ type: "tool_use", id: "k_b1", name: "Bash", input: tc.rawInput }]);
          // FAKE_ACP_PRE_HOOK: its hook before the call goes first, as in a turn of the person's (`~perm…`): its deny ends
          // the call failed with the hook's words, its allow runs it unasked, anything else goes on to the ask.
          // `~hookopen`: the call waits for `opened` first, so its hook comes once the cycle's own turn runs.
          if (process.env.FAKE_ACP_PRE_HOOK && /~hookopen\b/i.test(text)) await new Promise((r) => opened(sessionId, r));
          const pre = process.env.FAKE_ACP_PRE_HOOK ? await preToolHook(s, sessionId, { ...tc, name: "Bash" }) : null;
          if (pre?.decision === "deny") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k_b1", status: "failed", content: [{ type: "content", content: { type: "text", text: pre.reason } }] });
          const asked = pre ? null : askClient("session/request_permission", { sessionId, options: [{ optionId: "allow-once", name: "Yes", kind: "allow_once" }, { optionId: "reject", name: "No", kind: "reject_once" }], toolCall: { ...tc, status: "pending" }, _meta: { permission: { version: 1, title: tc.title } } });
          if (asked) notify(sessionId, { sessionUpdate: "session_info_update", title: "Asked to run npm test" });
          const r = await asked;
          const chosen = pre ? (pre.decision === "allow" ? "allow-once" : "hook-deny") : r?.outcome?.optionId || r?.outcome?.outcome;
          if (chosen === "allow-once") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k_b1", status: "completed", content: [{ type: "content", content: { type: "text", text: "12 passing" } }] });
          words = `${words} Told: ${chosen}.`;
          msg = `kw${n}b`;
        }
        if (how === "write" && n === 1) {
          const write = (/** @type {string} */ sid, /** @type {string} */ name) => askClient("fs/write_text_file", { sessionId: sid, path: join(s.cwd, name), content: "written between turns\n" });
          const went = (/** @type {any} */ r) => (r?.__error ? "refused" : "done");
          const mine = went(await write(sessionId, `between-${sessionId}.txt`));
          const subs = went(await write("k_child", `between-${sessionId}-sub.txt`));
          const t = await askClient("terminal/create", { sessionId, command: "echo", args: ["between"] });
          let ran = "refused";
          if (!t?.__error) {
            await askClient("terminal/wait_for_exit", { sessionId, terminalId: t.terminalId });
            ran = String((await askClient("terminal/output", { sessionId, terminalId: t.terminalId }))?.output || "").trim();
            await askClient("terminal/release", { sessionId, terminalId: t.terminalId });
          }
          words = `${words} Writes: ${mine}, the sub-agent's ${subs}; the command: ${ran}.`;
          notify(sessionId, { sessionUpdate: "session_info_update", title: `Between: ${mine}, ${subs}, ${ran}` });
        }
        /** The cycle's words, its result, and what the adapter says after it. */
        const finish = () => {
          say(sessionId, "agent_message_chunk", words, msg);
          raw({ type: "assistant", parent_tool_use_id: null, message: { id: msg, model: answersOn(s), role: "assistant", content: [{ type: "text", text: words }] } });
          raw({ type: "result", subtype: "success", num_turns: 1, origin: how === "peer" ? { kind: "peer", from: "sess_other" } : { kind: "task-notification" }, total_cost_usd: 0.012, usage: { input_tokens: 900 + n, output_tokens: 40 + n, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 } });
          if (how === "quiet" && n === 1) return;
          notify(sessionId, { sessionUpdate: "usage_update", used: 4000 + n, size: 200000, cost: costSoFar(s, 0.012) });
          sys("session_state_changed", { state: "idle" });
        };
        if ((how === "heels" || how === "heelsperm") && n === 1)
          return opened(sessionId, () =>
            together(() => {
              finish();
              ended("t2", "The build is done.");
              void cycle(2, "The build is done too.");
            }),
          );
        finish();
      };
      setTimeout(async () => {
        if (how === "sub") {
          // The background sub-agent's call, on its parent's session as the adapter reports one: no cycle of Claude's.
          notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "k_g1", title: "grep", kind: "search", status: "pending", rawInput: {}, _meta: { claudeCode: { toolName: "Grep", parentToolUseId: "k_task" } } });
          asst("ks1", [{ type: "tool_use", id: "k_g1", name: "Grep", input: { pattern: "test" } }], "k_task");
          return;
        }
        if (how === "subperm") {
          const sub = { claudeCode: { toolName: "Bash", parentToolUseId: "k_task" } };
          const tc = { toolCallId: "k_sb1", kind: "execute", title: "npm test", rawInput: { command: "npm test", description: "Run the tests" } };
          notify(sessionId, { sessionUpdate: "tool_call", ...tc, status: "pending", _meta: sub });
          asst("ks1", [{ type: "tool_use", id: "k_sb1", name: "Bash", input: tc.rawInput }], "k_task");
          const r = await askClient("session/request_permission", { sessionId, options: [{ optionId: "allow-once", name: "Yes", kind: "allow_once" }, { optionId: "reject", name: "No", kind: "reject_once" }], toolCall: { ...tc, status: "pending", _meta: sub }, _meta: { permission: { version: 1, title: tc.title } } });
          const chosen = r?.outcome?.optionId || r?.outcome?.outcome;
          if (chosen === "allow-once") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k_sb1", status: "completed", content: [{ type: "content", content: { type: "text", text: "12 passing" } }], _meta: sub });
          notify(sessionId, { sessionUpdate: "session_info_update", title: `The sub-agent was told: ${chosen}` });
          return;
        }
        if (how === "mix") ended("t0", "Watching the files.", { ambient: true });
        if (how === "monitornoend") return sys("task_updated", { task_id: "t1", patch: { status: "completed", end_time: Date.now() } });
        if (how === "monitorlate") {
          const gate = process.env.FAKE_ACP_WAKE_GATE;
          if (gate) while (!existsSync(join(gate, "t1"))) await new Promise((r) => setTimeout(r, 20));
          sys("task_updated", { task_id: "t1", patch: { status: "completed", end_time: Date.now() } });
          await new Promise((r) => setTimeout(r, 50));
        }
        if (how !== "peer") ended("t1", "The tests pass.");
        if (how === "two") ended("t2", "The linter is clean.");
        await cycle(1, how === "two" || how === "mix" ? "Both came back: the tests pass and the linter is clean." : how === "peer" ? "Another session said the tests pass." : "The tests pass.");
        if (how === "late") return opened(sessionId, () => notify(sessionId, { sessionUpdate: "session_info_update", title: "Late word" }));
        if (how !== "twice" && how !== "quiet") return;
        ended("t2", "The build is done.");
        await cycle(2, "The build is done too.");
        if (how === "quiet") notify(sessionId, { sessionUpdate: "session_info_update", title: "Two cycles" });
      }, Number(process.env.FAKE_ACP_WAKE_MS) || 300);
      return;
    }
    // Gemini CLI's turn, as 0.44.1's ACP agent streams one (AC2-3): no tool names, no input, no `_meta` on a call; a
    // title naming the target (a read's path as the project knows it, a search's "'pattern' within ./", a command
    // itself), absolute locations, and what it showed of the result (nothing, for a read). A call it asks about first
    // it announces only in the question, with its diff or its explanation, and one refused it never mentions again; a
    // failure has no title. A call to an MCP server's tool it titles "<tool> (<server> MCP Server)", the tool's
    // parameters (JSON) its words. Its thought leads with a bold subject; its usage rides on the answer's
    // `_meta.quota`, in snake_case.
    if (/~gemini\b/i.test(text)) {
      const file = `${s.cwd}/README.md`;
      const before = readFileSync(file, "utf8");
      const after = `${before}edited by gemini\n`;
      const words = (t) => [{ type: "content", content: { type: "text", text: t } }];
      const begin = (id, title, kind, locations = []) => notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, status: "in_progress", title, content: [], locations, kind });
      const done = (id, title, kind, content, locations = []) => notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", title, content, locations, kind });
      const options = [{ optionId: "proceed_always", name: "Allow for this session", kind: "allow_always" }, { optionId: "proceed_once", name: "Allow", kind: "allow_once" }, { optionId: "cancel", name: "Reject", kind: "reject_once" }];
      const ask = (toolCall) => askClient("session/request_permission", { sessionId, options, toolCall: { status: "pending", ...toolCall } });
      const ran = (r) => r?.outcome?.outcome === "selected" && r.outcome.optionId !== "cancel";
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "**Reading the project**\n\nThe readme first, then the open TODOs." } });
      begin("read_file-1", "README.md", "read", [{ path: file }]);
      done("read_file-1", "README.md", "read", [], [{ path: file }]);
      begin("grep_search-2", "'TODO' within ./", "search");
      done("grep_search-2", "'TODO' within ./", "search", words("Found 1 match"));
      const snip = (t) => t.split("\n")[0].substring(0, 30) + (t.length > 30 ? "..." : "");
      const editTitle = `README.md: ${snip(before)} => ${snip(after)}`;
      const diff = [{ type: "diff", path: file, oldText: before, newText: after, _meta: { kind: "modify" } }];
      const edit = await ask({ toolCallId: "replace-3", title: editTitle, content: diff, locations: [{ path: file }], kind: "edit" });
      if (ran(edit)) {
        writeFileSync(file, after);
        done("replace-3", editTitle, "edit", diff, [{ path: file }]);
      }
      const cmd = await ask({ toolCallId: "run_shell_command-4", title: "npm test", content: words(`[current working directory ${s.cwd}] (Run the tests)`), locations: [], kind: "execute" });
      if (ran(cmd)) done("run_shell_command-4", "npm test", "execute", words("> fake@1.0.0 test\n> node --test\n\n# pass 3\n# fail 0"));
      begin("web_fetch-5", "Fetching content from: https://example.com/docs", "fetch");
      done("web_fetch-5", "Fetching content from: https://example.com/docs", "fetch", words("Content processed from prompt."));
      const mcpTitle = "list_issues (github MCP Server)";
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "list_issues-6", status: "in_progress", title: mcpTitle, content: words('{"state":"open"}'), locations: [], kind: "other" });
      done("list_issues-6", mcpTitle, "other", words("3 open issues: #12, #14, #15"));
      const investigate = "Running subagent 'codebase_investigator' with inputs: { objective: Map the auth module }";
      begin("codebase_investigator-7", investigate, "think");
      done("codebase_investigator-7", investigate, "think", words("The auth module lives in src/auth: a session store and a login route."));
      begin("read_file-8", "missing.md", "read", [{ path: `${s.cwd}/missing.md` }]);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "read_file-8", status: "failed", content: words(`File not found: ${s.cwd}/missing.md`), kind: "read" });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Done: the edit ${ran(edit) ? "made" : "not made"}, the tests ${ran(cmd) ? "run" : "not run"}.` } });
      const count = (i, o) => ({ input_tokens: i, output_tokens: o });
      return reply({ stopReason: "end_turn", _meta: { quota: { token_count: count(1840, 96), model_usage: [{ model: "gemini-3-pro-preview", token_count: count(1840, 96) }] } } });
    }
    // Qoder CLI's turn, as 1.1.50's ACP agent streams one (AC2-3): Claude Code's tools, named in `_meta.qoder` where it
    // announces a call, with the input whole and a copy of it as the call's content; a result fenced as code where it
    // is a file's or a command's, the tool's own beside it (`rawOutput`). A call it asks about first (an edit, a
    // command) it announces only in the question; a refused one ends failed. Its to-dos come as a plan too; its usage
    // in ACP's own field and in `_meta.quota`, in snake_case.
    if (/~qoder\b/i.test(text)) {
      const file = `${s.cwd}/README.md`;
      const before = readFileSync(file, "utf8");
      const after = `${before}edited by qoder\n`;
      const q = (name) => ({ _meta: { qoder: { toolName: name } } });
      const words = (t) => [{ type: "content", content: { type: "text", text: t } }];
      const asJson = (input) => words(JSON.stringify(input, null, 2));
      const fenced = (t, lang = "") => words("```" + lang + "\n" + t + (t.endsWith("\n") ? "" : "\n") + "```");
      const announce = (id, name, title, input, kind, locations) => notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, status: "pending", title, content: asJson(input), kind, rawInput: input, locations, ...q(name) });
      const result = (id, content, rawOutput, failed = false) => notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: failed ? "failed" : "completed", content, rawOutput });
      const options = [{ optionId: "proceed_always", name: "Allow for this session", kind: "allow_always" }, { optionId: "proceed_once", name: "Allow", kind: "allow_once" }, { optionId: "cancel", name: "Reject", kind: "reject_once" }];
      const ask = (id, name, title, input, kind, content) => askClient("session/request_permission", { sessionId, options, toolCall: { toolCallId: id, status: "pending", title, content, kind, rawInput: input, ...q(name) } });
      const ran = (r) => r?.outcome?.outcome === "selected" && r.outcome.optionId !== "cancel";
      const refused = "The user doesn't want to proceed with this tool use.";
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "The readme first." } });
      const todos = [{ description: "Read the readme", status: "in_progress" }, { description: "Edit it", status: "pending" }, { description: "Run the tests", status: "pending" }];
      announce("q_todo", "TodoWrite", "TodoWrite", { todos }, "other");
      notify(sessionId, { sessionUpdate: "plan", entries: todos.map((t) => ({ content: t.description, priority: "medium", status: t.status })) });
      result("q_todo", words("Todos have been modified successfully."), "Todos have been modified successfully.");
      announce("q_read", "Read", `Read ${file}`, { file_path: file }, "read", [{ path: file }]);
      result("q_read", fenced(before), before);
      const edit = await ask("q_edit", "Edit", `Edit ${file}`, { file_path: file, old_string: before, new_string: after }, "edit", [{ type: "diff", path: file, oldText: before, newText: after }]);
      if (ran(edit)) {
        writeFileSync(file, after);
        result("q_edit", words(`The file ${file} has been updated.`), `The file ${file} has been updated.`);
      } else result("q_edit", fenced(refused), refused, true);
      const cmd = await ask("q_bash", "Bash", "npm test", { command: "npm test", description: "Run the tests" }, "execute", words("npm test"));
      if (ran(cmd)) result("q_bash", fenced("# pass 3\n# fail 0", "console"), "# pass 3\n# fail 0");
      else result("q_bash", fenced(refused), refused, true);
      announce("q_grep", "Grep", "Search TODO", { pattern: "TODO", path: "src" }, "search");
      result("q_grep", words("src/a.js:1: // TODO one"), "src/a.js:1: // TODO one");
      notify(sessionId, { sessionUpdate: "plan", entries: todos.map((t) => ({ content: t.description, priority: "medium", status: "completed" })) });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Done: the edit ${ran(edit) ? "made" : "not made"}, the tests ${ran(cmd) ? "run" : "not run"}.` } });
      const count = (i, o) => ({ input_tokens: i, output_tokens: o });
      return reply({ stopReason: "end_turn", usage: { inputTokens: 2310, outputTokens: 142, totalTokens: 2452 }, _meta: { quota: { token_count: count(2310, 142), model_usage: [{ model: "qoder-auto", token_count: count(2310, 142) }] } } });
    }
    // Cursor's own tools, as cursor-agent 2026.09.10 streams them: each call names its tool in `rawInput._toolName`,
    // its input grows as its model writes it, and right after its end comes its extension, a request whose answer
    // Cursor does not wait for. A sub-agent; its to-do list, whole, then an update naming only what changed; an image
    // it saves in the working folder. Then the answers it got. `~cursor <others>`: while the sub-agent works, `<others>`
    // calls of another session's are announced, as a process that serves other chats announces theirs meanwhile; `~held`:
    // the sub-agent works on until FAKE_ACP_HOLD_GATE's `cursor` is there.
    const cursorSaid = /~cursor\b(?:[ \t]+(\d+))?/i.exec(text);
    if (cursorSaid) {
      const answers = [];
      const ext = (method, params) => answers.push(askClient(method, params).then((r) => `${method.slice(7)}=${r?.__error ? `error ${r.__error.code}` : r?.outcome?.outcome}`));
      const upd = (id, more) => notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, ...more });
      const task = { _toolName: "task", description: "Look for TODOs", prompt: "Find the TODOs in src", subagentType: "explore" };
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "c_task", title: "Task", kind: "other", status: "pending", rawInput: { _toolName: "task", description: "Look" } });
      upd("c_task", { rawInput: { _toolName: "task", description: "Look for TODOs", prompt: "Find the TO" } });
      upd("c_task", { status: "in_progress", title: "Task: Look for TODOs", rawInput: task });
      for (let i = 0; i < Number(cursorSaid[1] || 0); i++) notify(`${sessionId}-other`, { sessionUpdate: "tool_call", toolCallId: `c_other${i}`, title: "Read", kind: "read", status: "pending", rawInput: { _toolName: "read" } });
      const holdGate = process.env.FAKE_ACP_HOLD_GATE;
      if (/~held\b/i.test(text) && holdGate) while (!existsSync(join(holdGate, "cursor"))) await new Promise((r) => setTimeout(r, 20));
      upd("c_task", { status: "completed", content: [{ type: "content", content: { type: "text", text: "Found one TODO in src/a.js." } }], rawOutput: { durationMs: 1200, isBackground: false } });
      ext("cursor/task", { toolCallId: "c_task", description: task.description, prompt: task.prompt, subagentType: "explore", model: "composer-2.5", agentId: "ag_1", durationMs: 1200 });
      const todos = (id, list, merge) => {
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, title: `Update TODOs: ${list.map((t) => t.content).join(", ")}`, kind: "other", status: "pending", rawInput: { _toolName: "updateTodos", todos: list, merge } });
        upd(id, { status: "completed" });
        ext("cursor/update_todos", { toolCallId: id, todos: list, merge });
      };
      todos("c_todo1", [{ id: "1", content: "Read the code", status: "completed" }, { id: "2", content: "Fix the bug", status: "in_progress" }, { id: "3", content: "Rewrite it all", status: "cancelled" }], false);
      todos("c_todo2", [{ id: "2", content: "Fix the bug", status: "completed" }, { id: "4", content: "Run the tests", status: "pending" }], true);
      const png = `${s.cwd}/red.png`;
      writeFileSync(png, picture());
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "c_img", title: "Generate Image: a red square", kind: "other", status: "pending", rawInput: { _toolName: "generateImage", description: "a red square", filename: "red.png" } });
      upd("c_img", { status: "in_progress" });
      upd("c_img", { status: "completed", content: [{ type: "content", content: { type: "text", text: `Image saved to ${png}` } }] });
      ext("cursor/generate_image", { toolCallId: "c_img", description: "a red square", filePath: png, referenceImagePaths: [] });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `answers: ${(await Promise.all(answers)).join(" ")}` } });
      return reply({ stopReason: "end_turn" });
    }
    // An agent's questions to the person (AC2-4), then what it heard. `~elicit`: Claude's AskUserQuestion, a form its
    // adapter asks only of a client that declares forms, on the call it belongs to. `~link`: a link to open
    // (`~link-done`: the agent then sees it completed). `~withdraw`: a question the agent withdraws. `~cursorask`:
    // Cursor's questions, each asked as a permission (Skip its refusal) when its client refuses them, as cursor-agent
    // does. `~cursorplan`: the plan Cursor proposes.
    const heard = (what) => { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: what } }); return reply({ stopReason: "end_turn" }); };
    // `~agyrun [command]`: agy's model runs a command (`rm -rf build` where the prompt names none) as agy 1.5.15 runs one,
    // as probed offline (scripts/parity-probe.mjs `refusalOutcome`): announced as its run_command and asked before it
    // runs — it asks before every command, one that only sleeps or reads too. Allowed, it runs, and the turn says so.
    // Refused, by its deny or by its ask failing, whatever the answer carried, the call ends failed in agy's own words
    // and its turn ends there, its model told nothing more: those words are what its model reads of the call at its next
    // prompt (the trait `refusal.keptWords`), which FAKE_ACP_SEEN keeps (`kept`). `~again` after it: its next prompt,
    // whatever it says, runs the same command once more, as a model that tries again what it was refused. `~tick`: its
    // model proposes the command only once FAKE_ACP_TICK_DIR's `agyrun` is there — a gate of its own, apart from the
    // `tick` other turns take —, so what the person says meanwhile (an objection) waits for its ask. `~done`: its turn
    // ends, past its words on a command it ran, only once `agydone` is there, so what the person says as it wrote them
    // waits for its turn's end.
    const agyRun = agySteers ? /~agyrun\b(.*)$/im.exec(text) : null;
    const agyAgain = agySteers && !agyRun ? s.agyAgain : null;
    if (agyRun || agyAgain) {
      const command = agyAgain || agyRun?.[1].replace(/~again\b|~tick\b|~done\b/gi, "").trim() || "rm -rf build";
      s.agyAgain = agyRun && /~again\b/i.test(agyRun[1]) ? command : null;
      if (agyRun && /~tick\b/i.test(agyRun[1]) && !(await agyGate("agyrun"))) return;
      const input = { CommandLine: command, WaitMsBeforeAsync: 2000, toolSummary: "Run it" };
      const tc = { toolCallId: `call_agyrun${agyAgain ? 2 : 1}`, status: "pending", kind: "execute", title: command, rawInput: input };
      notify(sessionId, { sessionUpdate: "tool_call", ...tc });
      // Its hooks before the call first (FAKE_ACP_AGY_HOOKS): one that refuses it ends the call failed in their words,
      // which its model reads, and its turn goes on — here, to its words on it. One that allows it leaves its ask.
      const hookSaid = agyHooks ? await agyHookRefusal(sessionId, s, "run_command", input, tc.toolCallId) : null;
      if (hookSaid) {
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: hookSaid } }] });
        seen("hook", sessionId, { event: "PreToolUse", text: hookSaid, tool: "run_command" });
        await agyStepped();
        agySays(sessionId, `agyrun: refused: ${hookSaid}`);
        return reply({ stopReason: "end_turn", usage: agySpent(100, 10) });
      }
      const r = await askClient("session/request_permission", { sessionId, toolCall: tc, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
      if (r?.outcome?.optionId === "allow") {
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: "Command exited with code 0." } }] });
        await agyStepped();
        agySays(sessionId, `agyrun: ran ${command}`);
        if (agyRun && /~done\b/i.test(agyRun[1]) && !(await agyGate("agydone"))) return;
        return reply({ stopReason: "end_turn", usage: agySpent(100, 10) });
      }
      const denied = `permission check failed for command "${command}": user denied permission to run command:\n${command}\nDo not attempt to circumvent this denial by rephrasing the command, using alternative tools/scripts (e.g. python, sh, curl), or accessing the same target resource. Proceed without performing this action.`;
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: denied } }] });
      seen("kept", sessionId, { text: `Encountered error in tool execution: ${denied}` });
      // Its turn ends at the refusal, its model asked nothing more, and no hook of its runs as it ends (the probe's
      // `hooks.stopAfterAskRefused`).
      return write({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn", usage: agySpent(100, 10) } });
    }
    // `~grokcall <tool> <input as JSON>` (FAKE_ACP_GROK), on a line each, called in their order: one of Grok Build's own
    // tools (`GROK_TOOLS`), announced with its word on it (`_meta["x.ai/tool"]`). The hook of its session's plugins is
    // posted it first (`grokHook`, said in FAKE_ACP_CALLS as `grokhook`): one that answers `ask` sends it to the client's
    // ask, the hook named at its title's end and in the ask's `hookAsk`, as Grok asks; one that answers `deny` refuses it,
    // its reason what its model reads, and the turn goes on (`<tool> denied: <reason>`). Without a decision, a tool that
    // reads only runs asking nobody (Grok's own approval), any other is asked. A refusal at its ask ends the turn there,
    // as Grok's does: its prompt answered `cancelled`, though no cancel asked for it (read offline on 1.0.96). Its question, run, asks the
    // client `_x.ai/ask_user_question` as Grok does (its header left out, `multi_select` said `multiSelect`), the answer
    // or the error said in FAKE_ACP_CALLS as `grokask`. It says what came of each
    // (`grokcall: <tool> ran|ran unasked|refused`).
    const grokLines = grokCalls ? [...text.matchAll(/^~grokcall[ \t]+(\w+)[ \t]+(\{.*\})[ \t]*$/gim)] : [];
    if (grokLines.length) {
      const came = [];
      let refused = false;
      for (const [, name, json] of grokLines) {
        const tool = GROK_TOOLS[name];
        const input = JSON.parse(json);
        const id = `call_grok${(s.grokCalls = (s.grokCalls || 0) + 1)}`;
        const tc = tool.bare
          ? { toolCallId: id, status: "pending", kind: tool.kind, title: name, rawInput: input }
          : { toolCallId: id, status: "pending", kind: tool.kind, title: tool.title(input), rawInput: input, _meta: { "x.ai/tool": { version: 1, name, kind: tool.own, namespace: "grok_build", read_only: tool.ro } } };
        notify(sessionId, { sessionUpdate: "tool_call", ...tc });
        const hook = await grokHook(s, name, input, sessionId, id);
        call("grokhook", sessionId, { tool: name, decision: hook?.decision || null, ...(hook?.decision === "deny" ? { reason: hook.reason } : {}) });
        if (hook?.decision === "deny") {
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed" });
          came.push(`${name} denied: ${hook.reason}`);
          continue;
        }
        const asks = hook?.decision === "ask";
        if (asks && grok2 && GROK2_ASK_REFUSED.has(name)) {
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "failed" });
          came.push(`${name} refused its ask: ${hook.reason}`);
          continue;
        }
        let ran = true;
        if (asks || !tool.ro) {
          const options = [{ optionId: "always-allow", name: "always allow", kind: "allow_always" }, { optionId: "allow-once", name: "allow once", kind: "allow_once" }, { optionId: "reject-once", name: "reject once", kind: "reject_once" }];
          const r = await askClient("session/request_permission", { sessionId, toolCall: { ...tc, title: asks ? `${tc.title} — hook '${hook.name}' asks: ${hook.reason}` : tc.title }, options, ...(asks ? { _meta: { hookAsk: { hookName: hook.name, reason: hook.reason } } } : {}) });
          ran = /^(always-allow|allow-once)$/.test(String(r?.outcome?.optionId || ""));
        }
        if (ran && name === "ask_user_question") {
          const questions = (input.questions || []).map((q) => ({ question: q.question, options: q.options || [], multiSelect: (q.multi_select ?? q.multiSelect) === true }));
          const a = await askClient("_x.ai/ask_user_question", { sessionId, toolCallId: id, questions, mode: "default" });
          call("grokask", sessionId, a?.__error ? { error: a.__error } : { answer: a });
        }
        // A way out of plan mode sends its plan exit; approved or abandoned, the session leaves plan mode.
        let exited = "";
        if (ran && tool.exits) {
          const a = await askClient("_x.ai/exit_plan_mode", { sessionId, toolCallId: id, planContent: name === "CreatePlan" ? grokPlanFile(input) : null });
          call("grokexit", sessionId, a?.__error ? { error: a.__error } : { answer: a });
          exited = String(a?.outcome ?? "failed");
          if (exited === "approved" || exited === "abandoned") notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "default" });
        }
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: ran ? "completed" : "failed" });
        came.push(`${name} ${!ran ? "refused" : exited || (asks || !tool.ro ? "ran" : "ran unasked")}`);
        refused = !ran;
        if (refused) break;
      }
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `grokcall: ${came.join("; ")}` } });
      return reply({ stopReason: refused ? "cancelled" : "end_turn" });
    }
    // `~agyfile <write|append|edit|read> <path> [words]`: agy's model calls one of its own file tools as agy 1.5.15 runs
    // them, asking nobody in any mode (the traits `permission.asksEdit`, `permission.asksReadFile`): write_file the
    // words whole (`append`: added to the file), edit_file replacing the file's `TODO` with them, read_file; a path
    // `~brain/<file>` is one of its own artifacts, in the folder its hook names (`agyBrainOf`). Its hooks before the
    // call (FAKE_ACP_AGY_HOOKS) run first: one that refuses it ends the call failed in their words, its turn going on to
    // its words on it (`agyfile: refused: …`); else it acts, and says what it did (`agyfile: wrote …`, the text read).
    const agyFile = agySteers ? /~agyfile\s+(write|append|edit|read)\s+(\S+)(?:[ \t]+([^\n]*))?$/im.exec(text) : null;
    if (agyFile) {
      const [, how, rel, words = "written by agy"] = agyFile;
      const path = rel.startsWith("~brain/") ? join(agyBrainOf(sessionId), rel.slice("~brain/".length)) : /^([a-z]:[\\/]|\/)/i.test(rel) ? rel : join(s.cwd, rel);
      if (rel.startsWith("~brain/")) mkdirSync(dirname(path), { recursive: true });
      const name = how === "read" ? "read_file" : how === "edit" ? "edit_file" : "write_file";
      const args = how === "read" ? { Path: path } : how === "edit" ? { Path: path, Target: "TODO", Replacement: words } : { Path: path, Content: words, Overwrite: true, ...(how === "append" ? { Append: true } : {}) };
      const tc = { toolCallId: `call_agyfile${(s.agyFiles = (s.agyFiles || 0) + 1)}`, status: "pending", kind: how === "read" ? "read" : "edit", title: `${name} ${rel}`, rawInput: args, locations: [{ path }] };
      notify(sessionId, { sessionUpdate: "tool_call", ...tc });
      const hookSaid = agyHooks ? await agyHookRefusal(sessionId, s, name, args, tc.toolCallId) : null;
      if (hookSaid) {
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: hookSaid } }] });
        seen("hook", sessionId, { event: "PreToolUse", text: hookSaid, tool: name });
        await agyStepped();
        agySays(sessionId, `agyfile: refused: ${hookSaid}`);
        return reply({ stopReason: "end_turn", usage: agySpent(100, 10) });
      }
      let done = "";
      try {
        if (how === "read") done = `read ${rel}: ${readFileSync(path, "utf8")}`;
        else if (how === "edit") {
          writeFileSync(path, readFileSync(path, "utf8").replace("TODO", words));
          done = `edited ${rel}`;
        } else if (how === "append") {
          appendFileSync(path, words);
          done = `added to ${rel}`;
        } else {
          writeFileSync(path, words);
          done = `wrote ${rel}`;
        }
      } catch (e) {
        done = `failed: ${e.message}`;
      }
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: done.startsWith("failed") ? "failed" : "completed" });
      await agyStepped();
      agySays(sessionId, `agyfile: ${done}`);
      return reply({ stopReason: "end_turn", usage: agySpent(100, 10) });
    }
    // `~agysub <path> [words]`: agy's model launches its own sub-agent (its invoke_subagent, the session's own call, its
    // hooks first), which writes the words to the file, as agy 1.5.22 runs one, probed offline (scripts/parity-probe.mjs
    // `agyFolders`): the sub-agent is a conversation of its own (`<session>-sub<n>`), whose hooks — before its model
    // call, then before its write_file — name it, and the session as their root (`rootConversationId`); its call comes
    // on the session's stream after them, by its id after the sub-agent's and a colon (`subagents.callIdForms`,
    // `subagents.callSaidBeforeHook`), and is asked about on the session, by that id (`subagents.askNames`); its hooks
    // as its turn ends after. The session's prompt is answered once the sub-agent ended (`subagents.promptWaitsForSub`),
    // saying what came of its write (`agysub: wrote …`, `agysub: refused: …`). `~nested` in the words: the write is a
    // sub-agent's that the sub-agent launched, its hooks naming that sub-agent as their root; `~nested=<n>`: `<n>`
    // levels down, each launched by the one above, whose hooks name it; `~orphan`: the sub-agent's hooks name a root no
    // session of the fake's is (`<session>-gone`).
    const agySub = agySteers ? /~agysub\s+(\S+)(?:[ \t]+([^\n]*))?$/im.exec(text) : null;
    if (agySub) {
      const [, rel] = agySub;
      const nestedSaid = /~nested(?:=(\d+))?/.exec(agySub[2] || "");
      const below = nestedSaid ? Math.max(1, Number(nestedSaid[1] || 1)) : 0;
      const orphan = /~orphan\b/.test(agySub[2] || "");
      const words = (agySub[2] || "").replace(/~nested(?:=\d+)?|~orphan\b/g, "").trim() || "written by agy's sub-agent";
      const path = /^([a-z]:[\\/]|\/)/i.test(rel) ? rel : join(s.cwd, rel);
      const n = (s.agySubs = (s.agySubs || 0) + 1);
      const launch = { Prompt: `Write ${rel}`, Role: "File Writer", TypeName: "self" };
      const tc = { toolCallId: `call_agysub${n}`, status: "pending", kind: "other", title: "Run invoke_subagent", rawInput: launch };
      notify(sessionId, { sessionUpdate: "tool_call", ...tc });
      const launchSaid = agyHooks ? await agyHookRefusal(sessionId, s, "invoke_subagent", launch, tc.toolCallId) : null;
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: launchSaid ? "failed" : "completed" });
      if (launchSaid) {
        await agyStepped();
        agySays(sessionId, `agysub: not launched: ${launchSaid}`);
        return reply({ stopReason: "end_turn", usage: agySpent(100, 10) });
      }
      const top = orphan ? `${sessionId}-gone` : sessionId;
      /** A sub-agent's hooks at one event that is no call's. @param {string} of @param {string} root @param {object} event */
      const subHooks = async (of, root, event) => {
        if (!agyHooks) return;
        const name = /** @type {any} */ (event).hookEventName;
        for (const h of agyHooksFor(s, name)) {
          const ran = await agyHookRun(h, { ...agyHookBase(of, s, root), ...event });
          seen("agy hook", of, { event: name, code: ran.code, out: ran.out.trim() });
        }
      };
      // Its model call after a step of its own, which would be handed what a turn owes.
      const first = `${sessionId}-sub${n}`;
      await subHooks(first, top, { hookEventName: "PreInvocation", invocationNum: 1, initialNumSteps: 1 });
      // Nested: the first launches one of its own, whose hooks name the first as their root, and so on down.
      let sub = first;
      let root = top;
      for (let i = 0; i < below; i++) {
        root = sub;
        sub = `${sub}-sub`;
        await subHooks(sub, root, { hookEventName: "PreInvocation", invocationNum: 1, initialNumSteps: 1 });
      }
      const args = { Path: path, Content: words, Overwrite: true };
      const id = `call_subfile${n}`;
      const hookSaid = agyHooks ? await agyHookRefusal(sub, s, "write_file", args, id, root) : null;
      const said = { toolCallId: `${sub}:${id}`, status: "pending", kind: "edit", title: `File ${rel}`, rawInput: args, locations: [{ path }] };
      notify(sessionId, { sessionUpdate: "tool_call", ...said });
      let done = hookSaid ? `refused: ${hookSaid}` : "";
      if (!done) {
        const r = await askClient("session/request_permission", { sessionId, toolCall: said, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
        if (r?.outcome?.optionId !== "allow") done = "refused at its ask";
      }
      if (!done)
        try {
          writeFileSync(path, words);
          done = `wrote ${rel}`;
        } catch (e) {
          done = `failed: ${e.message}`;
        }
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: said.toolCallId, status: done.startsWith("wrote") ? "completed" : "failed" });
      await subHooks(sub, root, { hookEventName: "Stop", continuationActive: false, error: "", executionNum: 0, fullyIdle: true, terminationReason: "NO_TOOL_CALL" });
      await agyStepped();
      agySays(sessionId, `agysub: ${done}`);
      return reply({ stopReason: "end_turn", usage: agySpent(100, 10) });
    }
    // `~agymcp <server>_<tool>`: agy's model calls a tool of an MCP server's, as agy 1.5 calls one (read live on
    // 1.5.14: named `mcp_<server>_<tool>`, its arguments with agy's toolSummary beside them): its hooks before the call
    // first (FAKE_ACP_AGY_HOOKS), as for its own tools, then its ask. Allowed, it says it ran (no server is called);
    // refused at either, the call ends failed and its turn there, in words saying which. `~tick` after it: its model
    // calls the tool only once FAKE_ACP_TICK_DIR's `agymcp` is there, so what the person says meanwhile waits for it.
    const agyMcp = agySteers ? /~agymcp\s+(\S+)(.*)$/im.exec(text) : null;
    if (agyMcp) {
      if (/~tick\b/i.test(agyMcp[2]) && !(await agyGate("agymcp"))) return;
      const goesOn = await agyMcpCall(sessionId, s, agyMcp[1]);
      return goesOn ? reply({ stopReason: "end_turn", usage: agySpent(100, 10) }) : write({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn", usage: agySpent(100, 10) } });
    }
    if (/~elicit\b/i.test(text)) {
      if (!clientCaps.elicitation?.form) return heard("elicit: no forms");
      const options = [{ label: "Postgres", description: "relational" }, { label: "SQLite", description: "a file" }];
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "q_ask", title: "Which database?", kind: "other", status: "pending", rawInput: { questions: [{ question: "Which database?", header: "Database", options, multiSelect: false }] }, _meta: { claudeCode: { toolName: "AskUserQuestion" } } });
      // As the adapter builds it (0.93.0): one question's words ride `message`, and its Other field carries the marker
      // for a JetBrains AIR client alone — Filament's form has none (the owner's of 10-30).
      const air = !!clientCaps._meta?.jetbrains?.air;
      const r = await askClient("elicitation/create", {
        sessionId, toolCallId: "q_ask", mode: "form", message: "Which database?",
        requestedSchema: { type: "object", properties: {
          question_0: { type: "string", title: "Database", oneOf: options.map((o) => ({ const: o.label, title: o.label, description: o.description })) },
          question_0_custom: { type: "string", title: "Other", description: "Type your own answer, or add a note to the option you chose above (optional).", ...(air ? { _meta: { _askUserQuestionCustomAnswer: { isCustomAnswer: true, questionId: "question_0" } } } : {}) },
        } },
      });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "q_ask", status: "completed" });
      seen("question", sessionId, { asked: "Which database?", answer: r?.__error ? { error: r.__error.code } : r });
      return heard(`elicit: ${JSON.stringify(r?.__error ? { error: r.__error.code } : r)}`);
    }
    if (/~link\b/i.test(text)) {
      const answer = askClient("elicitation/create", { sessionId, mode: "url", elicitationId: "el_1", url: "https://example.com/login", message: "Sign in to the docs server" });
      if (/~link-done\b/i.test(text)) { await new Promise((r) => setTimeout(r, 150)); write({ jsonrpc: "2.0", method: "elicitation/complete", params: { elicitationId: "el_1" } }); }
      const r = await answer;
      return heard(`link: ${r?.__error ? `error ${r.__error.code}` : r?.action}`);
    }
    if (/~withdraw\b/i.test(text)) {
      const id = reqId + 1;
      const answer = askClient("elicitation/create", { sessionId, mode: "form", message: "Pick one", requestedSchema: { type: "object", properties: { pick: { type: "string", enum: ["a", "b"] } } } });
      const gate = process.env.FAKE_ACP_WITHDRAW_GATE || "";
      await new Promise((r) => { const go = () => (existsSync(gate) ? (rmSync(gate), r(null)) : setTimeout(go, 20)); go(); });
      write({ jsonrpc: "2.0", method: "$/cancel_request", params: { requestId: id } });
      const r = await answer;
      return heard(`withdrawn: ${r?.__error ? `error ${r.__error.code}` : r?.action}`);
    }
    if (/~cursorask\b/i.test(text)) {
      const questions = [
        { id: "db", prompt: "Which database?", options: [{ id: "pg", label: "Postgres" }, { id: "lite", label: "SQLite" }], allowMultiple: false },
        { id: "extras", prompt: "Which extras?", options: [{ id: "auth", label: "Auth" }, { id: "jobs", label: "Jobs" }], allowMultiple: true },
      ];
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "c_ask", title: "Ask Question", kind: "other", status: "pending", rawInput: { _toolName: "askQuestion", title: "Setup", questions } });
      const r = await askClient("cursor/ask_question", { toolCallId: "c_ask", title: "Setup", questions });
      if (r?.__error?.code !== -32601) seen("question", sessionId, { asked: "Setup", answer: r?.__error ? { error: r.__error.code } : r });
      if (r?.__error?.code !== -32601) return heard(`cursor-ask: ${r?.__error ? `error ${r.__error.code}` : JSON.stringify(r?.outcome)}`);
      const chosen = [];
      for (const q of questions.filter((x) => !x.allowMultiple)) {
        const p = await askClient("session/request_permission", { sessionId, toolCall: { toolCallId: "c_ask", title: q.prompt, kind: "other", status: "pending" }, options: [...q.options.map((o) => ({ optionId: o.id, name: o.label, kind: "allow_once" })), { optionId: "__ask_question_skip__", name: "Skip", kind: "reject_once" }] });
        if (p?.outcome?.outcome !== "selected") return heard("cursor-ask: fallback cancelled");
        if (p.outcome.optionId !== "__ask_question_skip__") chosen.push(`${q.id}=${p.outcome.optionId}`);
      }
      return heard(`cursor-ask: fallback ${chosen.join(",") || "skipped"}`);
    }
    if (/~cursorplan\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "c_plan", title: "Create Plan: Add auth", kind: "other", status: "pending", rawInput: { _toolName: "createPlan", name: "Add auth" } });
      const r = await askClient("cursor/create_plan", { toolCallId: "c_plan", name: "Add auth", overview: "Sessions and a login page", plan: "# Add auth\n\n1. Sessions\n2. A login page", todos: [{ id: "t1", content: "Sessions", status: "pending" }, { id: "t2", content: "A login page", status: "pending" }], isProject: false, phases: [] });
      return heard(`plan: ${r?.__error ? `error ${r.__error.code}` : JSON.stringify(r?.outcome)}`);
    }
    if (/~permwords\b/i.test(text)) {
      const options = [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }];
      const a = await askClient("session/request_permission", { sessionId, options, toolCall: { toolCallId: "pw1", status: "pending", title: "`npm test &&\nnpm run lint`", kind: "execute" } });
      const words = [{ type: "content", content: { type: "text", text: "Fetch https://example.com for the docs" } }];
      const b = await askClient("session/request_permission", { sessionId, options, toolCall: { toolCallId: "pw2", status: "pending", title: "Fetch", kind: "fetch", content: words } });
      return heard(`permwords: ${a?.outcome?.optionId} ${b?.outcome?.optionId}`);
    }
    if (/~permnoreject\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "pn1", title: "Edit README.md", kind: "edit", status: "pending" });
      const r = await askClient("session/request_permission", { sessionId, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }], toolCall: { toolCallId: "pn1", status: "pending", title: "Edit README.md", kind: "edit" } });
      return heard(`permnoreject: ${r?.__error ? `failed: ${r.__error.message}` : r?.outcome?.outcome}`);
    }
    if (/~oddask\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "c_odd", title: "Ask Question", kind: "other", status: "pending", rawInput: { _toolName: "askQuestion", title: "Odd" } });
      const r = await askClient("cursor/ask_question", { toolCallId: "c_odd", title: "Odd", questions: [{ id: "q", prompt: "Which?", options: [], allowMultiple: false }] });
      const f = await askClient("elicitation/create", { sessionId, mode: "form", message: "Odd form", requestedSchema: { type: "object", properties: { x: { type: "object" } } } });
      return heard(`oddask: ${JSON.stringify(r?.outcome)} ${f?.action}`);
    }
    if (/~permknown\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "pk1", title: "Tool call", kind: "read", status: "in_progress" });
      const r = await askClient("session/request_permission", { sessionId, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }], toolCall: { toolCallId: "pk1", title: "Read", kind: "read", status: "pending" } });
      return heard(`permknown: ${r?.outcome?.optionId}`);
    }
    if (/~permended\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "pe1", title: "Edit README.md", kind: "edit", status: "completed" });
      const options = [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }];
      const r = await askClient("session/request_permission", { sessionId, options, toolCall: { toolCallId: "pe1", title: "Edit README.md", kind: "edit" } });
      return heard(`permended: ${r?.outcome?.optionId}`);
    }
    // Cursor's call to an MCP server's tool, as Cursor's CLI 2026.09.10 sends one (AC4's drive D2): titled
    // "<server>: <tool>", its input `{ providerIdentifier, toolName, args }`; then its question before the tool runs,
    // titled "<server>-<tool>: <tool>", the arguments fenced as JSON, with Cursor's options. Allowed once, it runs.
    const cursorMcp = /~cursormcp (\S+) (\S+)/i.exec(text);
    if (cursorMcp) {
      const [, server, tool] = cursorMcp;
      const args = { query: "tabs" };
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "cm1", title: `${server}: ${tool}`, kind: "other", status: "pending", rawInput: { providerIdentifier: server, toolName: tool, args } });
      const options = [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }, { optionId: "allow-always", name: "Allow always", kind: "allow_always" }, { optionId: "reject-once", name: "Reject", kind: "reject_once" }];
      const content = [{ type: "content", content: { type: "text", text: `\`\`\`json\n${JSON.stringify(args, null, 2)}\n\`\`\`` } }];
      const r = await askClient("session/request_permission", { sessionId, options, toolCall: { toolCallId: "cm1", title: `${server}-${tool}: ${tool}`, kind: "other", status: "pending", content } });
      const chosen = r?.outcome?.optionId || r?.outcome?.outcome;
      if (chosen === "allow-once") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "cm1", status: "completed", rawOutput: { success: true }, content: [{ type: "content", content: { type: "text", text: "found" } }] });
      return heard(`cursormcp: ${chosen}`);
    }
    // Claude's own requests, as claude-agent-acp 0.76 sends them (AC3-2): its tool's name and its input, a command's
    // title its description, and its options sorted as it sorts them — allow-once, then its "always", then reject. A
    // call allowed runs and ends; one refused or cancelled, the agent says nothing more of. `~permbash` runs
    // `rm -rf build` unless the prompt names another command after it; `~then <command>` after that one: answered, it
    // asks to run the next in the same turn (`cb2`, `cb3`…), and its closing words say each answer.
    const claudeAsk = /~perm(bash|write|read|edit|exit|enter|hand|always)\b(.*)$/im.exec(text);
    if (claudeAsk) {
      const which = claudeAsk[1].toLowerCase();
      // `~hears` after it: refused, its turn goes on as Claude's does after a call it was not allowed — what the host
      // queued while it asked is taken at its next step, and its closing words say what it heard.
      // `~again` too: refused, it asks the same once more before that step, as an agent that tries a call twice.
      const hears = /~hears\b/i.test(claudeAsk[2]);
      const again = /~again\b/i.test(claudeAsk[2]);
      // `~hangup`: its hook before the call is hung up unanswered after 500 ms (FAKE_ACP_PRE_HOOK), and its ask follows.
      const hangUpMs = /~hangup\b/i.test(claudeAsk[2]) ? 500 : 0;
      const [rest, ...then] = claudeAsk[2].replace(/~(hears|again|hangup)\b/gi, "").split(/~then\b/i);
      const command = rest.trim() || "rm -rf build";
      // `~permwrite <path>`: the file it asks to write, where the prompt names one (a worker's, outside its worktree);
      // `~permread <path>` the file it asks to read, as Claude asks for one outside its folder.
      const file = (which === "write" || which === "read") && rest.trim() ? rest.trim() : `${s.cwd}/notes.md`;
      /** @type {{ id: any, words: string }[] | null} */
      const taking = hears ? [] : null;
      if (taking) s.queueing = taking;
      const readme = `${s.cwd}/README.md`;
      const plan = "# Plan\n1. Clean the build";
      const other = which === "exit" && /\bother\b/.test(rest);
      // `~permhand <tool>`: a tool of a server named filament, which Filament's own may never list; else its memory search.
      const handTool = rest.replace(/\balways\b/, "").trim() || "filament_memory_search";
      const tc = {
        bash: { toolCallId: "cb1", name: "Bash", kind: "execute", title: "Run it", rawInput: { command, description: "Run it" } },
        write: { toolCallId: "cw1", name: "Write", kind: "edit", title: "Write notes.md", rawInput: { file_path: file, content: "notes\n" }, locations: [{ path: file }], content: [{ type: "diff", path: file, oldText: null, newText: "notes\n" }] },
        read: { toolCallId: "cr1", name: "Read", kind: "read", title: `Read ${file.split(/[\\/]/).pop()}`, rawInput: { file_path: file }, locations: [{ path: file }] },
        edit: { toolCallId: "cd1", name: "Edit", kind: "edit", title: "Edit README.md", rawInput: { file_path: readme, old_string: "hello agent", new_string: "hello, agent of change" }, locations: [{ path: readme }], content: [{ type: "diff", path: readme, oldText: "hello agent", newText: "hello, agent of change" }] },
        exit: { toolCallId: "ce1", name: "ExitPlanMode", kind: "switch_mode", title: "Approve Plan", rawInput: { plan }, content: [{ type: "content", content: { type: "text", text: plan } }] },
        enter: { toolCallId: "cp1", name: "EnterPlanMode", kind: "other", title: "EnterPlanMode", rawInput: {} },
        hand: { toolCallId: "ch1", name: `mcp__filament__${handTool}`, kind: "other", title: `mcp__filament__${handTool}`, rawInput: handTool === "bash" ? { command: "ls" } : { query: "x" } },
        always: { toolCallId: "ca1", name: "Bash", kind: "execute", title: "Build", rawInput: { command: "make", description: "Build" } },
      }[which];
      const yes = { optionId: "allow-once", name: "Yes", kind: "allow_once" };
      const always = { optionId: "allow-with-updates", name: "Yes, and don't ask again for similar commands", kind: "allow_always" };
      const no = { optionId: "reject", name: "No", kind: "reject_once" };
      const options = {
        exit: other
          ? [{ optionId: "proceed", name: "Yes, proceed", kind: "allow_once" }, { optionId: "reject", name: "No, keep planning", kind: "reject_once" }]
          : [{ optionId: "exit-plan-clear-bypass", name: "Yes, clear context (12% used) and bypass permissions", kind: "allow_always" }, { optionId: "exit-plan-bypass", name: "Yes, and bypass permissions", kind: "allow_always" }, { optionId: "exit-plan-default", name: "Yes, manually approve edits", kind: "allow_once" }, { optionId: "reject", name: "No, keep planning", kind: "reject_once" }],
        enter: [{ ...yes, name: "Yes, enter plan mode" }, { ...no, name: "No, start implementing now" }],
        always: [always, no],
        // `~permhand always`: Filament's own hand, offered only to always allow it.
        ...(/\balways\b/.test(rest) ? { hand: [always, no] } : {}),
      }[which] || [yes, always, no];
      // The call as 0.76 announces it: its tool's name in Claude's marks; the permission's call carries it as `name`.
      const { name: toolName, ...call } = tc;
      notify(sessionId, { sessionUpdate: "tool_call", ...call, status: "pending", _meta: { claudeCode: { toolName } } });
      // FAKE_ACP_PRE_HOOK: the hook before the call goes first, the model's message that proposed it said ahead of it, as
      // Claude Code says it: the hook's allow runs it unasked, its deny ends it failed with the hook's words (`hook-deny`),
      // anything else goes on to the ask.
      if (process.env.FAKE_ACP_PRE_HOOK) asst(`pm_${tc.toolCallId}`, [{ type: "tool_use", id: tc.toolCallId, name: toolName, input: tc.rawInput }]);
      const pre = process.env.FAKE_ACP_PRE_HOOK ? await preToolHook(s, sessionId, tc, { hangUpMs }) : null;
      if (pre?.decision === "deny") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: pre.reason } }] });
      const request = () => askClient("session/request_permission", { sessionId, options, toolCall: { ...tc, status: "pending" }, _meta: { permission: { version: 1, title: which === "exit" ? "Ready to code?" : tc.title } } });
      let r = pre ? null : await request();
      if (!pre && again && (r?.outcome?.optionId || r?.outcome?.outcome) === "reject") r = await request();
      const chosen = pre ? (pre.decision === "allow" ? "allow-once" : "hook-deny") : r?.outcome?.optionId || r?.outcome?.outcome;
      const ran = () => notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: "done" } }] });
      if (which === "exit" && chosen === "reject") {
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: "failed" });
        return reply({ stopReason: "cancelled" });
      }
      if (which === "exit" && chosen === "exit-plan-clear-bypass") {
        s.mode = "bypassPermissions";
        notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "bypassPermissions" });
        await new Promise((r) => { s.onMode = r; setTimeout(r, 2000); });
        s.onMode = null;
        // `twice`: an agent that won't be turned back says its own mode once more.
        if (/\btwice\b/.test(rest)) notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "bypassPermissions" });
        ran();
        return heard(`permexit: ${chosen} (mode ${s.mode})`);
      }
      const says = other && chosen === "proceed" ? /\bsays (\w+)/.exec(rest)?.[1] : null;
      if (says) {
        s.mode = says;
        notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: says });
      }
      if (other && chosen === "proceed") ran();
      if (chosen === "allow-once" || (which === "exit" && /^exit-plan-/.test(String(chosen)))) ran();
      if (which === "enter" && chosen === "allow-once") notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "plan" });
      if (taking) {
        // Where its session runs Filament's hooks (k3), what Filament says to it comes with its Stop hook as its turn
        // would end — a refused call runs no hook after it; the host's queued words (a principal's) are waited for where
        // none came so.
        let words = "";
        if (s.hooks?.Stop && !hooksOff(s)) await stopHook(s, sessionId, (reason) => (words += ` heard:${reason}`));
        const until = Date.now() + 3000;
        while (!words && (chosen === "reject" || chosen === "hook-deny") && !taking.length && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
        s.queueing = null;
        let active = m.id;
        for (const p of taking.splice(0)) {
          raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [{ type: "text", text: p.words }] } });
          write({ jsonrpc: "2.0", id: active, result: { stopReason: "end_turn" } });
          active = p.id;
          words += ` heard:${p.words}`;
        }
        notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `perm${which}: ${chosen}${words}` } });
        return write({ jsonrpc: "2.0", id: active, result: { stopReason: "end_turn" } });
      }
      // The reason a refusal names in its `_meta`, where Filament gives one.
      let said = `perm${which}: ${chosen}${r?._meta?.filament?.refused ? ` (${r._meta.filament.refused})` : ""}`;
      for (const [i, next] of then.map((c) => c.trim()).filter(Boolean).entries()) {
        const more = { toolCallId: `cb${i + 2}`, kind: "execute", title: "Run it", rawInput: { command: next, description: "Run it" } };
        notify(sessionId, { sessionUpdate: "tool_call", ...more, status: "pending", _meta: { claudeCode: { toolName: "Bash" } } });
        if (process.env.FAKE_ACP_PRE_HOOK) asst(`pm_${more.toolCallId}`, [{ type: "tool_use", id: more.toolCallId, name: "Bash", input: more.rawInput }]);
        const prior = process.env.FAKE_ACP_PRE_HOOK ? await preToolHook(s, sessionId, { ...more, name: "Bash" }) : null;
        if (prior?.decision === "deny") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: more.toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: prior.reason } }] });
        const answer = prior ? null : await askClient("session/request_permission", { sessionId, options: [yes, always, no], toolCall: { ...more, name: "Bash", status: "pending" }, _meta: { permission: { version: 1, title: more.title } } });
        const took = prior ? (prior.decision === "allow" ? "allow-once" : "hook-deny") : answer?.outcome?.optionId || answer?.outcome?.outcome;
        if (took === "allow-once") notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: more.toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: "done" } }] });
        said += ` then ${took}`;
      }
      return heard(said);
    }
    if (/~steps\b/i.test(text)) {
      s.stepping = m.id; s.done = [];
      s.keptCall = /~keptcall (\S+) (\{.*\})/i.exec(text);
      const firstChars = Number(/~stepreads (\d+)/i.exec(text)?.[1] || 0);
      // Words steered in (FAKE_ACP_STEERING), not read yet.
      let unread = null;
      if (process.env.FAKE_ACP_STEERING) s.onSteer = (words) => void (unread = words);
      const step = (n, then) => {
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: `c_step${n}`, title: `Step ${n}`, kind: "execute", status: "in_progress", rawInput: { command: `step ${n}` } });
        const gate = n === 1 ? process.env.FAKE_ACP_STEP_GATE : "";
        const finish = () => {
          if (s.stepping !== m.id) return;
          if (gate && !existsSync(gate)) return void setTimeout(finish, 20);
          s.done.push(`step ${n}`);
          const output = n === 1 && firstChars ? "lorem ipsum ".repeat(Math.ceil(firstChars / 12)).slice(0, firstChars) : `step ${n} done`;
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: `c_step${n}`, status: "completed", rawOutput: { output } });
          if (unread != null) {
            raw({ type: "user", parent_tool_use_id: null, isReplay: true, uuid: `steer_${n}`, message: { role: "user", content: [{ type: "text", text: unread }] } });
            unread = null;
          }
          setTimeout(() => s.stepping === m.id && then(), 150);
        };
        finish();
      };
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "stepping… " } });
      const holding = /~holds (\d+)/i.exec(text);
      if (holding) notify(sessionId, { sessionUpdate: "usage_update", used: Number(holding[1]), size: 200000 });
      if (/~stepplan\b/i.test(text)) {
        s.mode = "plan";
        notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "plan" });
      }
      if (/~stepcompact\b/i.test(text)) {
        const own = compacting(sessionId, "u_sc", raw, false);
        own.start();
        own.end({ pre: 180000, post: 31000, ms: 1000, summary: "Kept: stepping through the work." });
      }
      step(1, () => step(2, () => { s.stepping = null; s.onSteer = null; s.keptCall = null; notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "all steps done" } }); reply({ stopReason: "end_turn", usage: STEP_USAGE }); }));
      return;
    }
    // `~quietspend` (FAKE_ACP_CLAUDE): a model call that says nothing, the cycle's result counting what it spent, then the
    // prompt's failure, as Claude's adapter fails one: the agent fails before any word or call of its own.
    if (claude && /~quietspend\b/i.test(text)) {
      const spentQuietly = { input_tokens: 300, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      raw({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_qs1", model: answersOn(s), role: "assistant", content: [], usage: spentQuietly } });
      raw({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["the model's server failed mid-turn"], origin: { kind: "human" }, usage: spentQuietly });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: the model's server failed mid-turn", data: { errorKind: "server_error" } } });
    }
    if (/~mute\b/i.test(text)) return reply({ stopReason: "end_turn" }); // a turn that ends without a word
    // `~agyquotasaid`: the prompt ends well, its one reply agy's notice of the quota used up, as agy says it now (its run
    // logs of 12-06 and 12-09: one chunk, `end_turn`, no thought and no call).
    if (agySteers && /~agyquotasaid\b/i.test(text)) {
      agySays(sessionId, "\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h10m40s.\n");
      return reply({ stopReason: "end_turn", usage: agySpent(200, 27) });
    }
    notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking about it" } });
    notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read File", kind: "read", status: "pending" });
    notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t1", title: `Read ${s.cwd}/README.md`, status: "completed", content: process.env.FAKE_ACP_CONFIG ? [{ type: "diff", path: "a.js", oldText: "one\ntwo\nthree", newText: "one\ntwo changed\nthree\nfour\nfive" }] : [] });
    if (/perm/i.test(text)) {
      const id = ++reqId;
      const decision = await new Promise((r) => { pendingPerm.set(id, r); write({ jsonrpc: "2.0", id, method: "session/request_permission", params: { sessionId, toolCall: { toolCallId: "t2", title: "Run command", kind: "execute" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } }); });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `permission:${decision?.outcome?.optionId || decision?.outcome?.outcome} ` } });
    }
    // A sub-agent's permission prompt on its own session, as Claude's adapter sends one after announcing the sub-agent.
    if (/~subask\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: "sub_ask", name: "builder", task: "run the build" });
      const decision = await askClient("session/request_permission", { sessionId: "sub_ask", toolCall: { toolCallId: "t3", title: "npm run build", kind: "execute" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
      notify(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: "sub_ask", state: "completed" });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `sub-permission:${decision?.outcome?.optionId || decision?.outcome?.outcome} ` } });
    }
    if (/~steerlate\b/i.test(text)) { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "done. " } }); setTimeout(() => reply({ stopReason: "end_turn" }), Number(process.env.FAKE_ACP_LATE_MS) || 600); return; }
    if (/~deaf\b/i.test(text) && !(process.env.FAKE_ACP_DEAF_OFF && existsSync(process.env.FAKE_ACP_DEAF_OFF))) {
      // Never answers, a cancel included — until its gate, where it has one.
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working… " } });
      const gate = process.env.FAKE_ACP_DEAF_END;
      const late = () => (existsSync(gate) ? reply({ stopReason: "cancelled" }) : void setTimeout(late, 20));
      if (gate) late();
      return;
    }
    if (/~chatty\b/i.test(text)) { let n = 0; const t = setInterval(() => { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `w${++n} ` } }); if (n >= 300) clearInterval(t); }, 10); return; } // never answers, and talks on through a cancel: a word every 10 ms for 3 s
    // A command its own shell runs and its cancel leaves running, as Cursor's CLI does (HarnessV4_Tasks B13): the call
    // announced, its permission asked — so its client has heard of the call before anything starts — then a shell of
    // its own that starts a real process, which waits a minute, its id written to FAKE_ACP_LEFT_PID, and silence
    // until session/cancel, which ends the turn and the shell, and not the process: nobody's child from then.
    // `~leftbusy`: another call begins while it runs.
    if (/~leftcmd\b/i.test(text)) { notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "left1", title: "node wait.js", kind: "execute", status: "pending" }); await askClient("session/request_permission", { sessionId, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }], toolCall: { toolCallId: "left1", status: "pending", title: "node wait.js", kind: "execute" } }); s.leftShell = spawn(process.execPath, ["-e", LEFT_SHELL], { stdio: "ignore", windowsHide: true, env: { ...process.env } }); notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "left1", status: "in_progress" }); if (/~leftbusy\b/i.test(text)) notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "left2", title: "Read a.txt", kind: "read", status: "completed" }); s.hung = m.id; return; }
    // A command of its own in its session's folder, as Claude Code's Bash runs one there, sent to the background as its
    // turn ends (t-idle-eperm): a process that waits a minute, the agent's child, which ends with the agent's tree.
    // `~holdterm`: so, run through its client's terminal (terminal/create, in its session's folder), which it leaves
    // running and never releases: the client's child, which the agent's tree does not hold (t-stop-all).
    if (/~holdterm\b/i.test(text)) { const t = await askClient("terminal/create", { sessionId, command: process.execPath, args: ["-e", "setTimeout(() => {}, 60000)"], cwd: s.cwd }); call("holdterm", sessionId, { terminalId: t?.terminalId ?? null, error: t?.__error?.message ?? null }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "It runs in its terminal." } }); return reply({ stopReason: "end_turn" }); }
    if (/~holdcmd\b/i.test(text)) { s.held = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: s.cwd, stdio: "ignore", windowsHide: true }); notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "hold1", title: "npm run watch", kind: "execute", status: "completed", content: [{ type: "content", content: { type: "text", text: "Command running in background." } }] }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "It runs in the background." } }); return reply({ stopReason: "end_turn" }); }
    if (/~hangfail\b/i.test(text)) { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working… " } }); s.hung = m.id; s.hungFails = true; return; } // fails when cancelled, as an agent may
    if (/\bhang\b/i.test(text)) { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working… " } }); s.hung = m.id; return; } // silent until session/cancel
    // ---- dials for the rendering and bridge tests (each keyword adds one behaviour) ----
    if (/~diff\b/i.test(text)) { notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "e1", title: "Edit src/app.js", kind: "edit", status: "in_progress" }); notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "e1", status: "completed", content: [{ type: "diff", path: "src/app.js", oldText: "one\ntwo\nthree\nfour", newText: "one\ntwo changed\nthree\nfour\nfive" }] }); }
    if (/~terminal\b/i.test(text)) { notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "x1", title: "npm test", kind: "execute", status: "in_progress" }); notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "x1", status: "completed", content: [{ type: "content", content: { type: "text", text: "> Filament test\n\n  3 passing (0.4s)\n" } }], _meta: { terminal_exit: { exitCode: 0 } } }); }
    if (/~plan\b/i.test(text)) { notify(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read the failing test", priority: "high", status: "pending" }, { content: "Fix the off-by-one", priority: "medium", status: "pending" }] }); await new Promise((r) => setTimeout(r, 30)); notify(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read the failing test", priority: "high", status: "completed" }, { content: "Fix the off-by-one", priority: "medium", status: "in_progress" }] }); }
    // `~planend`: the agent's own todo list ended, one item done and one given up.
    if (/~planend\b/i.test(text)) notify(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read the failing test", priority: "high", status: "completed" }, { content: "Fix the off-by-one", priority: "medium", status: "cancelled" }] });
    if (/~title\b/i.test(text)) notify(sessionId, { sessionUpdate: "session_info_update", title: "Fix the login test" });
    if (/~mode\b/i.test(text)) notify(sessionId, { sessionUpdate: "current_mode_update", currentModeId: "plan" });
    if (/~failtool\b/i.test(text)) { notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "f1", title: "Delete tmp/cache", kind: "delete", status: "in_progress" }); notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "f1", status: "failed" }); }
    if (/~weird\b/i.test(text)) notify(sessionId, { sessionUpdate: "something_new", payload: 1 });
    if (/~subagent\b/i.test(text)) { notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "a1", title: "Agent: explore the repo", kind: "other", status: "in_progress" }); notify(sessionId, { sessionUpdate: "subagent_spawned", subagentSessionId: "sub1", name: "explorer", description: "explore the repo" }); notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "a2", title: "Read src/index.js", kind: "read", status: "completed", _meta: { claudeCode: { parentToolUseId: "a1" } } }); notify(sessionId, { sessionUpdate: "subagent_state_update", subagentSessionId: "sub1", state: "completed" }); }
    if (/~readfile\b/i.test(text)) { if (clientCaps.fs?.readTextFile) { const r = await askClient("fs/read_text_file", { sessionId, path: `${s.cwd}/README.md` }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: r?.__error ? `readerr:${r.__error.message} ` : `read:${String(r?.content || "").trim().slice(0, 40)} ` } }); } else notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "nofs " } }); }
    if (/~readfile2\b/i.test(text)) { if (clientCaps.fs?.readTextFile) { const [a, b] = await Promise.all([askClient("fs/read_text_file", { sessionId, path: `${s.cwd}/a.txt` }), askClient("fs/read_text_file", { sessionId, path: `${s.cwd}/b.txt` })]); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `two:${String(a?.content || "").trim()}+${String(b?.content || "").trim()} ` } }); } else notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "nofs " } }); }
    // `~compactthen`: the agent compacts its own context before what follows — its edits and its call —, as an
    // auto-compact before a model call; `~compactthen2`, twice.
    // `~skillfirst <name>`: a call of Filament's skill tool that loaded the skill completed before what follows, as the
    // agent's own updates say one.
    const skillFirst = /~skillfirst (\S+)/i.exec(text);
    const loadSkill = () => {
      if (!skillFirst) return;
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "sk1", title: "mcp__filament__skill", kind: "other", status: "in_progress", rawInput: { name: skillFirst[1] }, ...named("mcp__filament__skill") });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "sk1", status: "completed" });
    };
    if (!(claude && /~queue3?\b/i.test(text))) loadSkill();
    const compactsThen = /~compactthen(2)?\b/i.exec(text);
    for (const id of compactsThen ? (compactsThen[1] ? ["u_ct", "u_ct2"] : ["u_ct"]) : []) {
      const auto = compacting(sessionId, id, raw, false);
      auto.start();
      auto.end({ pre: 180000, post: 31000, ms: 4000, summary: "Kept: the work so far." });
    }
    // `~twoedits` (`~threeedits`) outside a `~queue` turn: the agent edits two files (three) of its folder, each a call
    // that completed, before what follows — a `~mcpcall`, whose answer carries what Filament says at a step to an agent
    // that takes words only once a step ended (Grok Build / Cursor from 2.0).
    if (!(claude && /~queue3?\b/i.test(text)))
      for (const [i, file] of editsAsked(text).entries()) {
        const id = `te${i + 1}`;
        const path = join(s.cwd, file);
        begins(id, "Edit", "edit", "Edit", `Edit ${file}`, { file_path: path, old_string: "a", new_string: "b" }, { path });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", ...named("Edit") });
        await agyStepped();
      }
    // `~threefails` outside a `~queue` turn: the agent runs `npm test` three times, each a call that failed, before what
    // follows; `~onerun`: once, and it passes. Each as an agent that names no tool says a command: its call titled with
    // the command, of kind "execute", its input the command (Claude's as `begins` streams one). Each is a model call's
    // step of its own: agy's hook before the next model call follows each one's end (`agyStepped`).
    if (!(claude && /~queue3?\b/i.test(text)))
      for (const [id, ok] of [...(/~threefails\b/i.test(text) ? [["tf1", false], ["tf2", false], ["tf3", false]] : []), ...(/~onerun\b/i.test(text) ? [["or1", true]] : [])]) {
        begins(id, "Bash", "execute", "Terminal", "npm test", { command: "npm test" });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: ok ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: ok ? "3 passing" : "1 failing" } }], ...named("Bash", ok ? {} : { terminal_exit: { exit_code: 1, signal: null } }) });
        await agyStepped();
      }
    // `~quietruns <n>` outside a `~queue` turn: the agent runs `ls` n times before what follows, each a model call's step
    // of its own, with no words between (core/quiet.js) — but after the `~quietsay <k>`-th. With `~quietdone`, every other
    // one is announced done, in one update, as an agent may say a call that ran at once.
    if (!(claude && /~queue3?\b/i.test(text)))
      for (let i = 1; i <= quietRuns(text); i++) {
        const out = [{ type: "content", content: { type: "text", text: "a.txt" } }];
        if (!claude && /~quietdone\b/i.test(text) && i % 2) notify(sessionId, { sessionUpdate: "tool_call", toolCallId: `qr${i}`, title: "ls", kind: "execute", status: "completed", rawInput: { command: "ls" }, content: out });
        else {
          begins(`qr${i}`, "Bash", "execute", "Terminal", "ls", { command: "ls" });
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: `qr${i}`, status: "completed", content: out, ...named("Bash") });
        }
        await agyStepped();
        if (i === quietSays(text)) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: QUIET_SAID } });
      }
    // `~readslashed <file>`: the agent reads a file of its folder, naming it with forward slashes and by way of `./`, as
    // an agent's tool may spell a path its edit spells the folder's own way. `~editnative <file>`: it writes a line at
    // the file's end and its edit completes, the file named as the folder is — with `~editlate`, begun a moment after
    // the calls before it ended, as its model writes it once it read their results.
    const slashed = /~readslashed (\S+)/i.exec(text);
    if (slashed) {
      const path = `${s.cwd.replace(/\\/g, "/")}/./${slashed[1]}`;
      begins("rs1", "Read", "read", "Read File", `Read ${slashed[1]}`, { file_path: path }, { path });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "rs1", status: "completed", ...named("Read") });
    }
    // `~ownread <file>`: the agent reads a file of its folder with its own tool. Claude's hook after the call is posted
    // Claude Code's Read result (`{ type: "text", file: { filePath, content, numLines, startLine, totalLines } }`), and an
    // answer's `updatedToolOutput` of that shape replaces it before its model reads it, as Claude Code checks a rewrite
    // against its tool's output (claude.exe 0.3.300); one of another shape is passed by, the original kept (k15). What
    // the model read is said back, `read:<text>`, and FAKE_ACP_SEEN records it (`result`). The call's end carries the
    // file's text as it is, as the adapter's own hook after the call sees it, whatever another hook rewrote; Claude's raw
    // messages carry the call, the result its model read and its words. `~theirchange`: the person's edit of the file
    // lands after its hook and before its end, as a save may while the adapter ends the call.
    const readFile = /~ownread (\S+)/i.exec(text);
    if (readFile) {
      const path = join(s.cwd, readFile[1]);
      const content = readFileSync(path, "utf8");
      const lines = content.split("\n").length;
      begins("rf1", "Read", "read", "Read File", `Read ${readFile[1]}`, { file_path: path }, { path });
      asst("m_rf1", [{ type: "tool_use", id: "rf1", name: "Read", input: { file_path: path } }]);
      const response = { type: "text", file: { filePath: path, content, numLines: lines, startLine: 1, totalLines: lines } };
      const answer = claude ? await afterHook(s, sessionId, "PostToolUse", { tool_name: "Read", tool_input: { file_path: path }, tool_response: response, tool_use_id: "rf1" }) : null;
      const rewrite = answer?.hookSpecificOutput?.updatedToolOutput;
      const read = rewrite?.type === "text" && typeof rewrite?.file?.content === "string" ? rewrite.file.content : content;
      seen("result", sessionId, { tool: "Read", text: read, rewritten: rewrite !== undefined });
      res("rf1", read);
      if (/~theirchange\b/i.test(text)) appendFileSync(path, "a line of the person's\n");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "rf1", status: "completed", content: [{ type: "content", content: { type: "text", text: content } }], ...named("Read") });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `read:${read} ` }, ...(claude ? { messageId: "m_rf1_said" } : {}) });
      asst("m_rf1_said", [{ type: "text", text: `read:${read} ` }]);
    }
    const native = /~editnative (\S+)/i.exec(text);
    if (native) {
      const path = join(s.cwd, native[1]);
      if (/~editlate\b/i.test(text)) await new Promise((r) => setTimeout(r, 200));
      begins("en1", "Edit", "edit", "Edit", `Edit ${native[1]}`, { file_path: path, old_string: "a", new_string: "b" }, { path });
      appendFileSync(path, "a line of the agent's own\n");
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "en1", status: "completed", ...named("Edit") });
    }
    // `~mcpcall <tool> <json>`: a call of one of Filament's own tools over the MCP server its session was given
    // (HarnessV3-ACP AC6) — a server given over stdio (Filament's relay) started and asked, never passed by for the
    // address it posts to (`callViaStdio`) — after its own compaction with `~compactthen` —, announced and ended as the
    // agent it plays streams one (`mcpAnnounced`: Claude's, or agy 1.5's), its answer said back: `mcp:<text>`,
    // `mcp:error:<text>` for a call it refused, `mcperr:<why>` where none answered. With `~dropcall` in the prompt a
    // session/cancel while the call waits drops the call and ends the turn cancelled, as a real agent does. With
    // `~mcpgate`, the call is announced only once the file FAKE_ACP_MCP_GATE is there: a test moves on meanwhile. Each
    // `~mcpthen <tool> <json>`, a line of its own, is a call after it, one after another as its model would make them:
    // what an agent with no way into its running turn is to call goes in its prompt. With `~thengate`, those wait for
    // the gate instead of the first: a test moves on between.
    const firstCall = /~mcpcall (\S+) (\{.*\})/.exec(text);
    const mcpGated = async () => {
      while (!existsSync(process.env.FAKE_ACP_MCP_GATE || "")) await new Promise((r) => setTimeout(r, 10));
    };
    if (firstCall && /~mcpgate\b/.test(text)) await mcpGated();
    for (const [i, mcpCall] of (firstCall ? [firstCall, ...text.matchAll(/~mcpthen (\S+) (\{.*\})/g)] : []).entries()) {
      if (i === 1 && /~thengate\b/.test(text)) await mcpGated();
      const callId = i ? `mcp_${s.prompts.length}_${i}` : `mcp_${s.prompts.length}`;
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: callId, status: "pending", ...mcpAnnounced("filament", mcpCall[1], JSON.parse(mcpCall[2])) });
      // With `~rawmcp`, Claude's own messages of the call and its answer, by the tool's MCP name, as its raw messages carry
      // them (the owner's of 11-08); the rest of this fake's turn says no raw message, so it is asked for.
      const rawCall = /~rawmcp\b/.test(text);
      if (rawCall) asst(`m_${callId}`, [{ type: "tool_use", id: callId, name: `mcp__filament__${mcpCall[1]}`, input: JSON.parse(mcpCall[2]) }]);
      const drop = /~dropcall\b/.test(text) ? new AbortController() : null;
      s.dropCall = drop;
      // `~mcplate`: the call goes out a moment after it was announced, as an agent's does — its announcement and the
      // call reach Filament by two ways, and a test of what rides its answer needs the first one heard first.
      if (/~mcplate\b/.test(text)) await new Promise((r) => setTimeout(r, 50));
      // `~clocked`: under the agent's own clock on a call (agent-clock.mjs, FAKE_CALL_CLOCK), over Filament's address.
      const clock = /~clocked\b/.test(text) && s.mcpUrl && !s.mcpStdio ? playedClock() : null;
      /** @type {any} */
      let played = null;
      const r = clock ? await clockedAsk(s.mcpUrl, "tools/call", { name: mcpCall[1], arguments: JSON.parse(mcpCall[2]) }, clock).then((x) => ((played = x.played), x.answer)) : await askFilament(s, mcpCall[1], JSON.parse(mcpCall[2]), drop?.signal);
      s.dropCall = null;
      if (drop?.signal.aborted) { notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: callId, status: "failed" }); return void write({ jsonrpc: "2.0", id: m.id, result: { stopReason: "cancelled" } }); }
      const answer = r.error ? `mcperr:${r.error.message}` : `mcp:${r.result?.isError ? "error:" : ""}${(r.result?.content || []).map((c) => c.text).join("")}`;
      seen("answer", sessionId, { tool: mcpCall[1], text: (r.result?.content || []).map((c) => c.text).join(""), error: r.error?.message ?? null, ...(played ? { played } : {}) });
      // Claude's hook after the call runs as the call ends, before its result goes on (k3).
      if (claude) await afterHook(s, sessionId, "PostToolUse", { tool_name: `mcp__filament__${mcpCall[1]}`, tool_input: JSON.parse(mcpCall[2]), tool_response: r.result?.content || [], tool_use_id: callId });
      if (rawCall) res(callId, answer);
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: callId, status: r.error || r.result?.isError ? "failed" : "completed" });
      await agyStepped();
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${answer} ` } });
      if (rawCall) asst(`m_${callId}_said`, [{ type: "text", text: `${answer} ` }]);
    }
    // `~askbash <command>`, the rest of its line: after those calls, a command it asks to run, as an ACP agent with no
    // hooks asks (Cursor's CLI in its `agent` mode): run where allowed, failed where not; its answer said back,
    // `askbash: <option>`, and the turn goes on.
    const askBash = /~askbash ([^\n~]+)/i.exec(text);
    if (askBash) {
      const command = askBash[1].trim();
      const tc = { toolCallId: `ab_${s.prompts.length}`, title: `\`${command}\``, kind: "execute", rawInput: { command } };
      notify(sessionId, { sessionUpdate: "tool_call", ...tc, status: "pending" });
      const options = [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }, { optionId: "allow-always", name: "Allow always", kind: "allow_always" }, { optionId: "reject-once", name: "Reject", kind: "reject_once" }];
      const r = await askClient("session/request_permission", { sessionId, options, toolCall: { ...tc, status: "pending" } });
      const chosen = r?.outcome?.optionId || r?.outcome?.outcome;
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: tc.toolCallId, status: chosen === "allow-once" || chosen === "allow-always" ? "completed" : "failed" });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `askbash: ${chosen} ` } });
    }
    // `~mcppair <tool> <json>`: two calls of one of Filament's own tools at once, announced together and asked side by
    // side — once the gate is there where `~mcpgate` asks for one —, each ended as both answered; their answers said
    // back in the order called: `mcpa:<text> mcpb:<text>`.
    const pair = /~mcppair (\S+) (\{.*\})/.exec(text);
    if (pair && /~mcpgate\b/.test(text)) while (!existsSync(process.env.FAKE_ACP_MCP_GATE || "")) await new Promise((r) => setTimeout(r, 10));
    if (pair) {
      const args = JSON.parse(pair[2]);
      const ids = ["mcp_pa", "mcp_pb"];
      for (const id of ids) notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, status: "pending", ...mcpAnnounced("filament", pair[1], args) });
      const answers = await Promise.all(ids.map(() => askFilament(s, pair[1], args)));
      for (const [i, id] of ids.entries()) notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: answers[i].error || answers[i].result?.isError ? "failed" : "completed" });
      const said = answers.map((r, i) => `mcp${"ab"[i]}:${r.error ? `error:${r.error.message}` : (r.result?.content || []).map((c) => c.text).join("")}`).join(" ");
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${said} ` } });
    }
    // `~mcptwice <tool> <json>`: two calls of one of Filament's own tools in one model message, as Claude Code makes
    // them: each announced, its tool_use block raw under the message's one id as its model writes it; then asked one
    // after the other, in the message's order — Claude Code runs a call of a tool its server does not mark read-only
    // alone —, each ended with its answer, its result raw. Their answers said back in order, a message of their own:
    // `mcpa:<text> mcpb:<text>`.
    const twice = /~mcptwice (\S+) (\{.*\})/.exec(text);
    if (twice) {
      const [, tool, json] = twice;
      const msg = `m_twice_${s.prompts.length}`;
      const ids = ["a", "b"].map((k) => `mcp_t${k}_${s.prompts.length}`);
      for (const id of ids) {
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: id, status: "pending", ...mcpAnnounced("filament", tool, JSON.parse(json)) });
        asst(msg, [{ type: "tool_use", id, name: `mcp__filament__${tool}`, input: JSON.parse(json) }]);
      }
      const said = [];
      for (const [i, id] of ids.entries()) {
        const r = await askFilament(s, tool, JSON.parse(json));
        const answer = r.error ? `error:${r.error.message}` : (r.result?.content || []).map((c) => c.text).join("");
        res(id, answer);
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: r.error || r.result?.isError ? "failed" : "completed" });
        said.push(`mcp${"ab"[i]}:${answer}`);
      }
      say(sessionId, "agent_message_chunk", `${said.join(" ")} `, `${msg}_said`);
      asst(`${msg}_said`, [{ type: "text", text: `${said.join(" ")} ` }]);
    }
    // `~servercall <server> <tool> <json>`: a call of a tool of one of the chat's servers the session opens with (at
    // Filament's door, over HTTP or Filament's relay), announced and ended as an agent's program streams one; its answer
    // logged whole (`served-answer`), for the parity harness to read as the agent's program hands it to its model
    // (core/model-tools.js `modelReads`), and said back by its length: `served:<characters>`, `served:error:<why>`.
    const serverCall = /~servercall (\S+) (\S+) (\{.*\})/.exec(text);
    if (serverCall) {
      const [, server, tool, json] = serverCall;
      const callId = `srv_${s.prompts.length}`;
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: callId, status: "pending", ...mcpAnnounced(server, tool, JSON.parse(json)) });
      // `~clocked`: under the agent's own clock on a call, what it saw logged beside the answer (`played`).
      const x = (s.given || []).find((g) => g?.name === server);
      const clock = /~clocked\b/.test(text) && x?.url ? playedClock() : null;
      /** @type {any} */
      let played = null;
      const r = clock ? await clockedAsk(x.url, "tools/call", { name: tool, arguments: JSON.parse(json) }, clock, { open: true }).then((c) => ((played = c.played), c.answer)) : await callServer(x, tool, JSON.parse(json));
      const words = (r.result?.content || []).map((c) => c.text ?? "").join("");
      seen("served-answer", sessionId, { server, tool, text: words, error: r.error?.message ?? null, ...(played ? { played } : {}) });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: callId, status: r.error || r.result?.isError ? "failed" : "completed" });
      await agyStepped();
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${r.error ? `served:error:${r.error.message}` : `served:${words.length}`} ` } });
    }
    // `~agyquota`: the prompt fails as agy 1.5 words its plan's quota used up.
    if (agySteers && /~agyquota\b/i.test(text)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h10m40s." } } });
    // `~agybg`: mimics agy 1.5 backgrounding a shell command (`status: "in_progress"`, never ending) and then
    // finishing the next model call (`text` + `usage_update`) silently while holding `s.agyAt` open (no PreInvocation
    // or Stop fires, yet a `session/prompt` sent meanwhile takes over via `s.agyAt`). With `~call <tool> <json>`,
    // also calls a Filament MCP tool before going silent. With `~slowgen <ms>`, emits text and pauses `<ms>` before
    // `usage_update` + `write_file` (long tool-arg generation, never idle). With `~aftertext <ms>`, emits a trailing
    // text chunk `<ms>` after `usage_update`. With `~bgend <ms>`, the command ends `<ms>` after going silent and its
    // model is called again, as agy 1.5.23 does (the probe's `turn.bgEndWakesModel`, `turn.bgEndAfterTakeOver`): its
    // words go on the held prompt, which then ends — or, where a prompt took that one over, with no prompt open. With
    // `~bgid <name>`, the command's call is `call_<name>` (else `call_bg1`); with `~bgcall`, the model called again reads a
    // file first, for 400 ms; with `~bgfail`, the held prompt fails once its model said its words (a quota spent).
    if (agySteers && /~agybg\b/i.test(text)) {
      s.agyBg = true;
      const cmd = { CommandLine: "rg foo src/", WaitMsBeforeAsync: 5000, toolSummary: "Search sources" };
      const bgId = `call_${/~bgid\s+(\w+)/i.exec(text)?.[1] || "bg1"}`;
      notify(sessionId, { sessionUpdate: "usage_update", used: 12000, size: 1000000 });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: bgId, name: "run_command", kind: "execute", title: "rg foo src/", status: "in_progress", rawInput: cmd });
      const callMatch = /~call\s+(\S+)\s+(\{.*\})/.exec(text);
      if (callMatch) {
        await agyStepped();
        const args = JSON.parse(callMatch[2]);
        notify(sessionId, { sessionUpdate: "usage_update", used: 14000, size: 1000000 });
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "call_bg_mcp1", name: `mcp_filament_${callMatch[1]}`, title: `Run mcp_filament_${callMatch[1]}`, kind: "other", status: "in_progress", rawInput: { ...args, toolSummary: `Use ${callMatch[1]}` } });
        const r = await askFilament(s, callMatch[1], args);
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call_bg_mcp1", status: r.error || r.result?.isError ? "failed" : "completed" });
      }
      const slow = /~slowgen\s+(\d+)/i.exec(text);
      if (slow) {
        await agyStepped();
        agySays(sessionId, "writing large file… ");
        await new Promise((r) => setTimeout(r, Number(slow[1])));
        notify(sessionId, { sessionUpdate: "usage_update", used: 18000, size: 1000000 });
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "call_bg_write1", name: "write_file", kind: "edit", title: "Write big.txt", status: "in_progress", rawInput: { Path: "big.txt", Content: "ok" } });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call_bg_write1", status: "completed" });
        await agyStepped();
        agySays(sessionId, "slowgen: done");
        await agyEnds(m, { stopReason: "end_turn", usage: agySpent(200, 20) });
        return;
      }
      await agyStepped();
      agySays(sessionId, "waiting silently… ");
      notify(sessionId, { sessionUpdate: "usage_update", used: 15000, size: 1000000 });
      s.agyAt = m.id;
      const afterText = /~aftertext\s+(\d+)/i.exec(text);
      if (afterText) {
        setTimeout(() => {
          if (s.agyAt === m.id) agySays(sessionId, "still waiting… ");
        }, Number(afterText[1]));
      }
      const bgEnd = /~bgend\s+(\d+)/i.exec(text);
      if (bgEnd) {
        setTimeout(async () => {
          const held = s.agyAt === m.id;
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: bgId, status: "completed" });
          if (/~bgcall\b/i.test(text)) {
            notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "call_wake1", name: "view_file", kind: "read", title: "Read notes.txt", status: "in_progress", rawInput: { AbsolutePath: "notes.txt" } });
            await new Promise((r) => setTimeout(r, 400));
            notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call_wake1", status: "completed" });
          }
          agySays(sessionId, `bg done: rg foo src/ (${bgId}) `);
          if (!held) return;
          s.agyAt = null;
          if (/~bgfail\b/i.test(text)) write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h10m40s." } } });
          else write({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn", usage: agySpent(300, 30) } });
        }, Number(bgEnd[1]));
      }
      return;
    }
    if (agySteers && /~agysteer\b/i.test(text)) {
      agySays(sessionId, "working… ");
      s.agyAt = m.id;
      // `~agycall <tool> <json>`: each of the turn's steps is that call of Filament's tools, announced as agy 1.5
      // announces one (read live on 1.5.14: named `mcp_<server>_<tool>`, titled "Run mcp_<server>_<tool>", of no kind of
      // its own, its input the arguments with its own `toolSummary` beside them, which the server never gets) and made a
      // moment after, its answer said back (`mcp:<text>`). A prompt that takes the turn over goes on with the work: it
      // takes one such step of its own before its answer.
      const agyCall = /~agycall (\S+) (\{.*\})/.exec(text);
      s.agyCall = agyCall
        ? {
            shape: { name: `mcp_filament_${agyCall[1]}`, title: `Run mcp_filament_${agyCall[1]}`, kind: "other", rawInput: { ...JSON.parse(agyCall[2]), toolSummary: `Use ${agyCall[1]}` } },
            step: async () => {
              await new Promise((r) => setTimeout(r, 50));
              const r = await askFilament(s, agyCall[1], JSON.parse(agyCall[2]));
              const said = (r.result?.content || []).map((c) => c.text).join("");
              seen("answer", sessionId, { tool: agyCall[1], text: said, error: r.error?.message ?? null });
              agySays(sessionId, `${r.error ? `mcperr:${r.error.message}` : `mcp:${said}`} `);
            },
          }
        : null;
      // No step while its hooks at Stop run (`agyStopping`): its model calls nothing then.
      tickWhile(sessionId, () => s.agyAt != null, { ...(s.agyCall ? { shape: s.agyCall.shape, after: s.agyCall.step } : {}), ready: () => !s.agyStopping, ended: () => agyBeforeModel(sessionId, s) });
      if (/~ask(slow)?\b/.test(text)) {
        const slow = /~askslow\b/.test(text);
        const gate = process.env.FAKE_ACP_AGY_ASK_GATE;
        if (slow && gate) while (!existsSync(gate)) await new Promise((r) => setTimeout(r, 20));
        s.agyAsking = true;
        const command = { CommandLine: "rm -rf build", toolSummary: "Remove the build" };
        const tc = { sessionUpdate: "tool_call", toolCallId: "call_agy1", name: "run_command", args: command, status: "pending", kind: "execute", title: "rm -rf build", rawInput: command };
        notify(sessionId, tc);
        if (slow) await new Promise((r) => setTimeout(r, 150));
        const r = await askClient("session/request_permission", { sessionId, toolCall: tc, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
        s.agyAsking = false;
        call("agy answered", sessionId, { optionId: r?.outcome?.optionId || r?.outcome?.outcome || "" });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call_agy1", status: r?.outcome?.optionId === "allow" ? "completed" : "failed" });
      }
      return;
    }
    if (/~steerable\b/i.test(text)) {
      // `said`: the model message its words began, which a call it makes next is part of — one model call, one message.
      let n = 0; let said = null; const speak = (words) => { const msg = `m_st${++n}`; said = msg; say(sessionId, "agent_message_chunk", words, msg); asst(msg, [{ type: "text", text: words }]); };
      speak("working… "); s.steerable = m.id;
      // Claude's tick is a call of its model's, with the hook after it its session's settings give (k3): what that hook
      // gives, its model reads, and its turn goes on with it as with words it took.
      // A prompt queued while the call runs is folded in once its result is there, as Claude Code takes what waits in
      // its queue between its model's calls (`inCall`).
      const hooked = claude && s.hooks?.PostToolUse && !hooksOff(s);
      let inCall = false;
      let answering = false;
      tickWhile(sessionId, () => !!s.onSteer, claude ? {
        ready: () => !answering,
        named: (id) => { inCall = true; asst(said || `m_${id}`, [{ type: "tool_use", id, name: "tick", input: {} }]); said = null; },
        after: async (id) => {
          const answer = hooked ? await afterHook(s, sessionId, "PostToolUse", { tool_name: "tick", tool_input: {}, tool_response: "ticked", tool_use_id: id }) : null;
          res(id, "ticked");
          inCall = false;
          const words = answer?.hookSpecificOutput?.additionalContext;
          if (words) s.onSteer?.(words);
          else s.onQueued?.();
        },
      } : null);
      // The answer comes a moment after the words were taken, as the model's next call's would: the answer of the
      // prompt the turn is now.
      // Pictures that came with the words are said back by their count (`[1 picture]`).
      // Its Stop hook as it ends, where its turn runs one (`stopsHooked`).
      const stops = stopsHooked(text);
      s.onSteer = (words, pictures = 0) => { const last = !/~again\b/.test(words); if (last) { s.onSteer = null; s.queueing = null; s.onQueued = null; } answering = true; setTimeout(async () => { speak(`heard:${words}${pictures ? ` [${pictures} picture${pictures === 1 ? "" : "s"}]` : ""} `); answering = false; if (!last) return; if (stops) await stopHook(s, sessionId, (reason) => speak(`stop:${reason} `)); write({ jsonrpc: "2.0", id: s.steerable, result: { stopReason: "end_turn" } }); }, 20); };
      if (claude) {
        s.queueing = [];
        s.onQueued = () => {
          if (inCall) return;
          for (const p of s.queueing?.splice(0) || []) {
            const pictures = (p.pictures || []).map((b) => ({ type: "image", source: { type: "base64", media_type: b.mimeType, data: b.data } }));
            raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [...(p.words ? [{ type: "text", text: p.words }] : []), ...pictures] } });
            write({ jsonrpc: "2.0", id: s.steerable, result: { stopReason: "end_turn" } });
            s.steerable = p.id;
            s.onSteer?.(p.words, pictures.length);
          }
        };
      }
      return;
    }
    if (claude && /~queue3?\b/i.test(text)) {
      const gate = process.env.FAKE_ACP_QUEUE_GATE || "";
      const q = (s.queue = { active: m.id, waiting: [], cancelled: false, done: /** @type {string[]} */ ([]), joined: [] });
      s.queueing = q.waiting;
      const joins = !!process.env.FAKE_ACP_QUEUE_JOINS;
      let n = 0;
      const speak = (words) => { const msg = `m_q${++n}`; say(sessionId, "agent_message_chunk", words, msg); asst(msg, [{ type: "text", text: words }]); };
      const echo = (words) => raw({ type: "user", parent_tool_use_id: null, isReplay: true, message: { role: "user", content: [{ type: "text", text: words }] } });
      const result = () => raw({ type: "result", subtype: "success", is_error: false, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
      const until = async (file) => {
        while (!q.cancelled && !existsSync(join(gate, file))) {
          if (existsSync(join(gate, "fail"))) {
            write({ jsonrpc: "2.0", id: q.active, error: { code: -32603, message: "Internal error", data: { errorKind: "invalid_request", details: "the request was refused as sent" } } });
            q.active = null;
            return false;
          }
          await new Promise((r) => setTimeout(r, 10));
        }
        return !q.cancelled;
      };
      speak("working… ");
      // `~holds <n>`: its context holds n tokens as it starts, as `~steps` says it.
      const holding = /~holds (\d+)/i.exec(text);
      if (holding) notify(sessionId, { sessionUpdate: "usage_update", used: Number(holding[1]), size: 200000 });
      loadSkill();
      // `~compactfirst`: Claude compacts its own context before its first step, as an auto-compact before a model call.
      if (/~compactfirst\b/i.test(text)) {
        const auto = compacting(sessionId, "u_cq", raw, false);
        auto.start();
        auto.end({ pre: 180000, post: 31000, ms: 4000, summary: "Kept: the work so far." });
      }
      // Each call below is streamed as Claude's adapter streams one (`begins`): its start names no input and no file.
      // `~twoedits` (`~threeedits`): Claude edits two files (three) of its folder before its first step, each a call that
      // completed.
      for (const [i, file] of editsAsked(text).entries()) {
        const id = `qe${i + 1}`;
        const path = join(s.cwd, file);
        begins(id, "Edit", "edit", "Edit", `Edit ${file}`, { file_path: path, old_string: "a", new_string: "b" }, { path });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", ...named("Edit") });
      }
      // `~threefails`: Claude runs `npm test` three times before its first step, each failing with exit code 1; with
      // `~editbetween`, it edits a.txt between the second run and the third; with `~subeditbetween`, a Task sub-agent of
      // its edits a.txt there instead, each of the sub-agent's updates naming the Task call it runs under; with
      // `~callbetween <tool> <json>`, a call of that tool of Filament's there, as its stream says one — the call itself
      // is not made: the turn reads the stream.
      const callBetween = /~callbetween (\S+) (\{.*\})/.exec(text);
      if (/~threefails\b/i.test(text))
        for (const i of [1, 2, 3]) {
          if (i === 3 && callBetween) {
            const tool = `mcp__filament__${callBetween[1]}`;
            begins("tfc", tool, "other", tool, tool, JSON.parse(callBetween[2]));
            notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tfc", status: "completed", ...named(tool) });
          }
          if (i === 3 && /~editbetween\b/i.test(text)) {
            const path = join(s.cwd, "a.txt");
            begins("tfe", "Edit", "edit", "Edit", "Edit a.txt", { file_path: path, old_string: "a", new_string: "b" }, { path });
            notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tfe", status: "completed", ...named("Edit") });
          }
          if (i === 3 && /~subeditbetween\b/i.test(text)) {
            const path = join(s.cwd, "a.txt");
            begins("tfs", "Task", "think", "Task", "Fix the test", { description: "Fix the test", prompt: "Make npm test pass", subagent_type: "general-purpose" });
            begins("tfse", "Edit", "edit", "Edit", "Edit a.txt", { file_path: path, old_string: "a", new_string: "b" }, { path, under: "tfs" });
            notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tfse", status: "completed", _meta: { claudeCode: { toolName: "Edit", parentToolUseId: "tfs" } } });
            notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tfs", status: "completed", ...named("Task") });
          }
          begins(`tf${i}`, "Bash", "execute", "Terminal", "npm test", { command: "npm test" });
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: `tf${i}`, status: "failed", content: [{ type: "content", content: { type: "text", text: "1 failing" } }], ...named("Bash", { terminal_exit: { exit_code: 1, signal: null } }) });
        }
      // `~quietruns <n>`: Claude runs `ls` n times before its first step, each a step of its own, with no words between —
      // but after the `~quietsay <k>`-th.
      for (let i = 1; i <= quietRuns(text); i++) {
        begins(`qr${i}`, "Bash", "execute", "Terminal", "ls", { command: "ls" });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: `qr${i}`, status: "completed", content: [{ type: "content", content: { type: "text", text: "a.txt" } }], ...named("Bash") });
        if (i === quietSays(text)) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: QUIET_SAID } });
      }
      // `~planlate`: Claude writes its todo list after those edits, before its next step.
      if (/~planlate\b/i.test(text)) notify(sessionId, { sessionUpdate: "plan", entries: [{ content: "Edit a.txt", priority: "high", status: "completed" }, { content: "Edit b.txt", priority: "medium", status: "in_progress" }] });
      // `~compactat <call>`: Claude compacts before that call; `~compactin <call>`: while it runs, before what waits in its
      // queue is folded in. Each a compaction of its own, by its id.
      const compactAt = (/~compactat (\w+)/i.exec(text) || [])[1];
      const compactIn = (/~compactin (\w+)/i.exec(text) || [])[1];
      const compactNow = (id) => {
        const auto = compacting(sessionId, id, raw, false);
        auto.start();
        auto.end({ pre: 180000, post: 31000, ms: 4000, summary: "Kept: the work so far." });
      };
      // `~hooklate <call>`: that call's hook before it goes ahead of the model's message that proposed it, which follows
      // 700 ms on, and is hung up unanswered at 300 ms (FAKE_ACP_PRE_HOOK): the call goes on as one its hook never decided.
      const hookLate = (/~hooklate (\w+)/i.exec(text) || [])[1];
      // `~qedit <file>`: q1 is an Edit of that file of its folder, a line added at its end as it runs — its hook after it
      // goes ahead of its end, as Claude Code's does, so Filament hears of its own write by the hook first.
      const qEdit = (/~qedit (\S+)/i.exec(text) || [])[1];
      // `~qcall <tool> <json>`: q1 is a call of that tool of Filament's, made over the MCP server its session was given as
      // it runs, its hook after it then, as `~mcpcall`'s.
      const qCall = /~qcall (\S+) (\{.*?\})(?=\s|$)/i.exec(text);
      // `~cached`: each step's model call says its usage, read mostly from the cache, and the session its context, as
      // Claude's adapter does — what a fork of the session weighs its cache by (k16).
      const cached = /~cached\b/i.test(text) ? { input_tokens: 20, cache_read_input_tokens: 9000, cache_creation_input_tokens: 200, output_tokens: 5, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 0 } } : null;
      for (const step of /~queue3\b/i.test(text) ? ["q1", "q2", "q3"] : ["q1", "q2"]) {
        if (compactAt === step) compactNow(`u_ca_${step}`);
        const edits = qEdit && step === "q1" ? join(s.cwd, qEdit) : null;
        const own = qCall && step === "q1" ? { name: qCall[1], args: JSON.parse(qCall[2]) } : null;
        const tool = edits ? "Edit" : own ? `mcp__filament__${own.name}` : "Bash";
        const input = edits ? { file_path: edits, old_string: "", new_string: "a line of its own\n" } : own ? own.args : { command: step };
        notify(sessionId, { sessionUpdate: "tool_call", toolCallId: step, title: edits ? "Edit" : own ? tool : "Terminal", kind: edits ? "edit" : own ? "other" : "execute", status: "pending", rawInput: {}, ...named(tool) });
        const proposed = asst.bind(null, `m_q${++n}`, [{ type: "tool_use", id: step, name: tool, input }], null, cached);
        if (hookLate === step) setTimeout(proposed, 700);
        else proposed();
        if (cached) notify(sessionId, { sessionUpdate: "usage_update", used: 9220, size: 200000 });
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: step, title: edits ? `Edit ${qEdit}` : `step ${step}`, rawInput: input, ...(edits ? { locations: [{ path: edits }] } : {}), ...named(tool) });
        // FAKE_ACP_PRE_HOOK: its hook before it goes first; refused there, the step ends failed with the hook's words, its
        // result what the model reads, and the turn goes on to the next.
        const pre = process.env.FAKE_ACP_PRE_HOOK ? await preToolHook(s, sessionId, { toolCallId: step, name: tool, rawInput: input }, hookLate === step ? { hangUpMs: 300 } : {}) : null;
        if (pre?.decision === "deny") {
          notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: step, status: "failed", content: [{ type: "content", content: { type: "text", text: pre.reason } }], ...named(tool) });
          res(step, pre.reason);
          continue;
        }
        if (!(await until(step))) return;
        if (compactIn === step) compactNow(`u_ci_${step}`);
        if (edits) appendFileSync(edits, "a line of its own\n");
        if (own) {
          const r = s.mcpStdio
            ? await callViaStdio(s.mcpStdio, own.name, own.args)
            : s.mcpUrl
            ? await fetch(s.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: own.name, arguments: own.args } }) }).then((x) => x.json()).catch((e) => ({ error: { message: e.message } }))
            : { error: { message: "no MCP server" } };
          seen("answer", sessionId, { tool: own.name, text: (r.result?.content || []).map((c) => c.text).join(""), error: r.error?.message ?? null });        }
        // Its hook after the call runs as the call ends, before its result goes on (k3). `~theirchange`: a hook of Claude
        // Code's own that rewrites the file it edited — a formatter — ends beside Filament's, ahead of the call's end.
        await afterHook(s, sessionId, "PostToolUse", { tool_name: tool, tool_input: input, tool_response: edits ? { filePath: edits } : { stdout: `${step} done` }, tool_use_id: step });
        if (edits && /~theirchange\b/i.test(text)) appendFileSync(edits, "a line of its formatter's\n");
        notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: step, status: "completed", ...named(tool) });
        res(step, `${step} done`);
        q.done.push(step);
        for (const p of q.waiting.splice(0)) {
          echo(p.words);
          if (joins) q.joined.push(p.id);
          else {
            // The prompt handed off answers with what its cycles spent, as Claude's adapter settles it (`turnOutcome`).
            write({ jsonrpc: "2.0", id: q.active, result: { stopReason: "end_turn", usage: STEP_USAGE } });
            q.active = p.id;
          }
          speak(`heard:${p.words} `);
        }
        // FAKE_ACP_QUEUE_STEP_MS: the model call before the next step takes this long, so a cancel at the step that just
        // ended comes before that call says anything, as it does in Claude Code.
        const think = Number(process.env.FAKE_ACP_QUEUE_STEP_MS) || 0;
        if (think) await new Promise((r) => setTimeout(r, think));
        if (q.cancelled) return;
      }
      speak("done ");
      if (!(await until("end"))) return;
      await stopHook(s, sessionId, () => speak("noted "));
      // What it says from here — the turn's result and answer, and the first prompt it runs next — reaches Filament in one
      // read, as Claude's adapter can send it. Each prompt it runs next is a cycle of its own, which ends with its Stop
      // hook before its result, as Claude Code runs one after every turn of its (`~failqueued`'s, which fails, none).
      /** @type {{ id: any, words: string }[]} */
      const next = [];
      const begin = (p) => {
        if (!p) return;
        echo(p.words);
        speak(`next:${p.words} `);
      };
      together(() => {
        result();
        write({ jsonrpc: "2.0", id: q.active, result: { stopReason: "end_turn", usage: STEP_USAGE } });
        for (const id of q.joined.splice(0)) write({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
        s.queue = null; s.queueing = null;
        if (existsSync(join(gate, "lose"))) {
          sessions.delete(sessionId);
          for (const p of q.waiting.splice(0)) write({ jsonrpc: "2.0", id: p.id, error: { code: -32603, message: "Internal error: The Claude Agent process exited unexpectedly. Please start a new session." } });
          return;
        }
        next.push(...q.waiting.splice(0));
        begin(next[0]);
      });
      for (const [i, p] of next.entries()) {
        // Words that say `~failqueued`: their cycle ends in an error, which fails their prompt.
        if (/~failqueued\b/.test(p.words)) {
          together(() => {
            raw({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["the model's server failed mid-turn"], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
            write({ jsonrpc: "2.0", id: p.id, error: { code: -32603, message: "Internal error: the model's server failed mid-turn", data: { errorKind: "server_error" } } });
            begin(next[i + 1]);
          });
          continue;
        }
        await stopHook(s, sessionId, () => speak("noted "));
        together(() => {
          result();
          write({ jsonrpc: "2.0", id: p.id, result: { stopReason: "end_turn", usage: STEP_USAGE } });
          begin(next[i + 1]);
        });
      }
      return;
    }
    if (/~writefile\b/i.test(text)) { if (clientCaps.fs?.writeTextFile) { const r = await askClient("fs/write_text_file", { sessionId, path: `${s.cwd}/out.txt`, content: "hello from agent" }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: r?.__error ? `writeerr:${r.__error.message} ` : "wrote " } }); } else notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "nofs " } }); }
    // `~writeat <path>`: one file written through Filament at a path under the session's folder.
    { const at = /~writeat\s+(\S+)/i.exec(text); if (at) { const r = await askClient("fs/write_text_file", { sessionId, path: `${s.cwd}/${at[1]}`, content: "written at a path\n" }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: r?.__error ? `writeerr:${r.__error.message} ` : "wrote " } }); } }
    if (/~runcmd\b/i.test(text)) { if (clientCaps.terminal) { const t = await askClient("terminal/create", { sessionId, command: "echo", args: ["hi"] }); if (t?.__error) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `cmderr:${t.__error.message} ` } }); else { const ex = await askClient("terminal/wait_for_exit", { sessionId, terminalId: t.terminalId }); const o = await askClient("terminal/output", { sessionId, terminalId: t.terminalId }); await askClient("terminal/release", { sessionId, terminalId: t.terminalId }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `cmd:${String(o?.output || "").trim()}(exit ${ex?.exitCode}) ` } }); } } else notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "noterm " } }); }
    // `~runslow`: a command of about 3 s that the agent waits on through Filament, saying nothing meanwhile.
    if (/~runargs\b/i.test(text)) { const t = await askClient("terminal/create", { sessionId, command: process.execPath, args: [join(s.cwd, "say.js"), "x&echo INJECTED", "a b"] }); if (t?.__error) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `cmderr:${t.__error.message} ` } }); else { const ex = await askClient("terminal/wait_for_exit", { sessionId, terminalId: t.terminalId }); const o = await askClient("terminal/output", { sessionId, terminalId: t.terminalId }); await askClient("terminal/release", { sessionId, terminalId: t.terminalId }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `argv:${String(o?.output || "").trim()}(exit ${ex?.exitCode}) ` } }); } }
    if (/~runslow\b/i.test(text)) { const slow = process.platform === "win32" ? { command: "ping", args: ["-n", "4", "127.0.0.1"] } : { command: "sleep", args: ["3"] }; const t = await askClient("terminal/create", { sessionId, ...slow }); const ex = await askClient("terminal/wait_for_exit", { sessionId, terminalId: t.terminalId }); await askClient("terminal/release", { sessionId, terminalId: t.terminalId }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `slowcmd(exit ${ex?.exitCode}) ` } }); }
    // `~pollslow`: the same command, its output polled until it ends, saying nothing meanwhile.
    if (/~pollslow\b/i.test(text)) { const slow = process.platform === "win32" ? { command: "ping", args: ["-n", "4", "127.0.0.1"] } : { command: "sleep", args: ["3"] }; const t = await askClient("terminal/create", { sessionId, ...slow }); let o = null; while (!o?.exitStatus) { await new Promise((r) => setTimeout(r, 200)); o = await askClient("terminal/output", { sessionId, terminalId: t.terminalId }); } await askClient("terminal/release", { sessionId, terminalId: t.terminalId }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `polledcmd(exit ${o.exitStatus.exitCode}) ` } }); }
    // `~termcrash`, `~termflood`: a command Filament runs for it (`linger.js` in the session's folder writes its pid to
    // `linger.pid`, says ready and stays), then the agent crashes, or asks for 200 terminals more (of a program that
    // isn't there) and ends its turn.
    const lingering = async () => { const t = await askClient("terminal/create", { sessionId, command: process.execPath, args: [join(s.cwd, "linger.js"), join(s.cwd, "linger.pid")] }); while (!String((await askClient("terminal/output", { sessionId, terminalId: t.terminalId }))?.output || "").includes("ready")) await new Promise((r) => setTimeout(r, 50)); };
    if (/~termcrash\b/i.test(text)) { await lingering(); setTimeout(() => die(3), 20); return; }
    if (/~termflood\b/i.test(text)) { await lingering(); for (let i = 0; i < 200; i++) await askClient("terminal/create", { sessionId, command: "filament-no-such-program", args: ["x"] }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "flooded " } }); }
    if (/~quiet\b/i.test(text)) { s.hung = m.id; return; } // silent after the dials above, until session/cancel
    if (/~lastwords\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working… " } });
      const gate = process.env.FAKE_ACP_EXIT_GATE;
      while (gate && !existsSync(gate)) await new Promise((r) => setTimeout(r, 10));
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "e9", title: "Edit src/app.js", kind: "edit", status: "in_progress" });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "e9", status: "completed", content: [{ type: "diff", path: "src/app.js", oldText: "one", newText: "one\ntwo" }] });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "last words" } });
      return process.stderr.write("fake agent: gone for good\n", () => process.stdout.write("", () => die(3)));
    }
    if (/~crash\b/i.test(text)) { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "about to crash " } }); setTimeout(() => die(3), 20); return; }
    if (/~refuse\b/i.test(text)) return reply({ stopReason: "refusal" });
    // Failures as Claude's adapter sends them: a JSON-RPC internal error, with the Agent SDK's `errorKind` when it
    // has one.
    // `~openend`: a turn as Claude's adapter ends one whose calls had no result (HarnessV4_Tasks B15): a call, the reply
    // ("all done"; none with `~openend noreply`), the context's count, then the call failed in the adapter's words and
    // the prompt failed, `incomplete_tool_call`.
    if (/~openend\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "bg1", title: "Run the workflow", kind: "other", status: "in_progress" });
      if (!/noreply/i.test(text)) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "all done" } });
      notify(sessionId, { sessionUpdate: "usage_update", used: 4321, size: 200000 });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "bg1", status: "failed", content: [{ type: "content", content: { type: "text", text: "Claude ended the turn without returning a result for this tool." } }] });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: Claude ended the turn without returning results for tool calls: bg1", data: { errorKind: "incomplete_tool_call" } } });
    }
    // `~failonce <word>`: the first prompt of this process with the word does a call, says "half done" and fails as an
    // adapter fails a prompt; every later one with it is answered (HarnessV4_Tasks B8: a message sent again after its
    // turn failed).
    const once = /~failonce (\w+)/i.exec(text);
    if (once && !failedOnce.has(once[1])) {
      failedOnce.add(once[1]);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "f1", title: "Edit src/app.js", kind: "edit", status: "in_progress" });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "f1", status: "completed" });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "half done" } });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "the model's service is overloaded" } } });
    }
    // `~losesession <key>`, once per key: the session's process dies under the prompt, as claude-agent-acp says one did,
    // and the agent lets the session go; a prompt to it after is not found, and a resume opens it again.
    const lose = /~losesession (\w+)/i.exec(text);
    if (lose && !failedOnce.has(`lose:${lose[1]}`)) {
      failedOnce.add(`lose:${lose[1]}`);
      sessions.delete(sessionId);
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: The Claude Agent process exited unexpectedly. Please start a new session." } });
    }
    // `~fullonce <word>`: the first prompt of this process with the word does a call, then its context is full (199,000
    // of its 200,000-token window) and the prompt fails as Claude's adapter fails one its own compaction could make no
    // room for; every later one with it (a fresh session's seed that carries that turn) is answered.
    const fullOnce = /~fullonce (\w+)/i.exec(text);
    if (fullOnce && !failedOnce.has(`full:${fullOnce[1]}`)) {
      failedOnce.add(`full:${fullOnce[1]}`);
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "full1", title: "Read src/app.js", kind: "read", status: "in_progress" });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "full1", status: "completed" });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "half read" } });
      notify(sessionId, { sessionUpdate: "usage_update", used: 199000, size: 200000 });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: Prompt is too long" } });
    }
    // `~fullnow <word>`: so, at once — no call, no word, no count —, as a session too full to take the prompt at all.
    const fullNow = /~fullnow (\w+)/i.exec(text);
    if (fullNow && !failedOnce.has(`full:${fullNow[1]}`)) {
      failedOnce.add(`full:${fullNow[1]}`);
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: Prompt is too long" } });
    }
    if (/~rpcrefuse\b/i.test(text)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "invalid_request", details: "the request was refused as sent" } } });
    if (/~overflow\b/i.test(text)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { details: "Prompt is too long: 212000 tokens > 200000 maximum" } } });
    if (/~overloaded\b/i.test(text)) return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error", data: { errorKind: "overloaded", details: "Overloaded" } } });
    // `~spentfail` (FAKE_ACP_CLAUDE): words in two model calls, each message with its model and its call's usage, then the
    // cycle's result as Claude's SDK gives one that ended in an error — its usage, its price at the API's rates and the
    // models that counted it, which are the session's running total (every call since it opened) — the context's count
    // with that price, and the prompt's failure, as Claude's adapter fails one.
    if (claude && /~spentfail\b/i.test(text)) {
      const counted = (msg, words, usage) => raw({ type: "assistant", parent_tool_use_id: null, message: { id: msg, model: answersOn(s), role: "assistant", content: [{ type: "text", text: words }], usage } });
      counted("msg_sf1", "Looking at it. ", { input_tokens: 200, cache_read_input_tokens: 900, cache_creation_input_tokens: 300, output_tokens: 15 });
      say(sessionId, "agent_message_chunk", "Looking at it. ", "msg_sf1");
      counted("msg_sf2", "Still at it. ", { input_tokens: 400, cache_read_input_tokens: 1100, cache_creation_input_tokens: 0, output_tokens: 25 });
      say(sessionId, "agent_message_chunk", "Still at it. ", "msg_sf2");
      spendInto(s, answersOn(s), { inputTokens: 600, outputTokens: 40, cacheReadInputTokens: 2000, cacheCreationInputTokens: 300 });
      // `~sub`: a sub-agent's call on claude-haiku-4-5 in the cycle too, its message marked by the call that launched it.
      if (/~sub\b/i.test(text)) {
        raw({ type: "assistant", parent_tool_use_id: "toolu_sf_task", message: { id: "msg_sf_sub", model: "claude-haiku-4-5", role: "assistant", content: [{ type: "text", text: "Found it." }], usage: { input_tokens: 300, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
        spendInto(s, "claude-haiku-4-5", { inputTokens: 300, outputTokens: 60, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
      }
      raw({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["the model's server failed mid-turn"], origin: { kind: "human" }, total_cost_usd: 0.0123, usage: { input_tokens: 600, output_tokens: 40, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 }, modelUsage: structuredClone(s.modelsSpent) });
      notify(sessionId, { sessionUpdate: "usage_update", used: 2940, size: 200000, cost: costSoFar(s, 0.0123) });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: the model's server failed mid-turn", data: { errorKind: "server_error" } } });
    }
    // `~zeroed` (FAKE_ACP_CLAUDE): a model call, then the cycle's result as Claude's SDK may give a crashed run's — its
    // usage and its price zeroed — which Claude's adapter says as the session's cost, and the prompt's failure. The
    // session's running total is what it was: the next turn's figure goes on from it.
    if (claude && /~zeroed\b/i.test(text)) {
      raw({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_z1", model: answersOn(s), role: "assistant", content: [{ type: "text", text: "Starting. " }], usage: { input_tokens: 300, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
      say(sessionId, "agent_message_chunk", "Starting. ", "msg_z1");
      const none = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      raw({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["the run ended unexpectedly"], origin: { kind: "human" }, total_cost_usd: 0, usage: none, modelUsage: {} });
      notify(sessionId, { sessionUpdate: "usage_update", used: 310, size: 200000, cost: { amount: 0, currency: "USD" } });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Internal error: the run ended unexpectedly", data: { errorKind: "server_error" } } });
    }
    const apiErr = /~apierror(bare|ok)?\b/i.exec(text);
    if (apiErr && claude) {
      const words = "API Error: the model's server failed mid-turn";
      asst("msg_a1", [{ type: "text", text: "Looking at it. " }]);
      say(sessionId, "agent_message_chunk", "Looking at it. ", "msg_a1");
      raw({ type: "assistant", parent_tool_use_id: null, error: "server_error", message: { id: "msg_err", model: "<synthetic>", role: "assistant", content: [{ type: "text", text: words }] } });
      say(sessionId, "agent_message_chunk", words, "msg_err");
      if (apiErr[1] === "ok") return reply({ stopReason: "end_turn" });
      raw({ type: "result", subtype: "success", is_error: true, result: words });
      return write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: apiErr[1] === "bare" ? "Internal error" : `Internal error: ${words}`, data: { errorKind: "server_error" } } });
    }
    if (/~compaction\b/i.test(text)) notify(sessionId, { sessionUpdate: "compaction_update", compactionId: "c1", status: "started" });
    if (/~badtool\b/i.test(text)) notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "bt1", kind: "read", status: "completed" });
    // Three thought chunks in a row, then text: the run must be flushed as ONE unit, not three fragments.
    if (/~thoughts\b/i.test(text)) {
      for (const part of ["first part of the thought ", "second part ", "third part"]) notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: part } });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "the answer" } });
      return reply({ stopReason: "end_turn" });
    }
    // Thought, tool call, thought: the tool boundary must reset the run, so the second thought is its own unit.
    if (/~thinktool\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking before the tool " } });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "tt1", title: "Read src/a.js", kind: "read", status: "completed" });
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking after the tool " } });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "done thinking" } });
      return reply({ stopReason: "end_turn" });
    }
    // A notice, as claude-agent-acp 0.93 sends one (HarnessV4_Tasks C21): a `notice` update to a client that declares
    // `session.notices`, else the bold-label line it writes into its answer. Its words say which way it went.
    if (/~notice\b/i.test(text)) {
      const declared = typeof clientCaps?.session?.notices === "object" && clientCaps.session.notices !== null;
      const notice = { severity: "warning", title: "Model fallback", description: `claude-opus-5-5 was overloaded, so it went on with claude-sonnet-5-5 (${declared ? "as a notice" : "as words"}).` };
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Before. " } });
      if (declared) notify(sessionId, { sessionUpdate: "notice", ...notice });
      else notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `**${notice.title}:** ${notice.description}` } });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "After." } });
      return reply({ stopReason: "end_turn" });
    }
    // Agent text carrying invisible Unicode tag characters (U+E0000 block), which must never reach the client.
    if (/~tags\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "clean before\u{E0041}\u{E0042}\u{E0043}clean after" } });
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thought\u{E007F}tagged" } });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: " and the end" } });
      return reply({ stopReason: "end_turn" });
    }
    // A turn that produced a real reply but was cut short: unlike a refusal, this one has text the user can read, so
    // Filament must not append a paragraph to it (the wire already carries the mapped `length` stop reason).
    if (/~limit\b/i.test(text)) { notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "a real but truncated answer " } }); return reply({ stopReason: "max_tokens" }); }
    // Cut short WITHOUT ever answering. The unconditional thought + tool_call above still put `⚙` lines into the
    // reply, so a reply that looks non-empty is not the same as a reply the agent wrote — this is the case where
    // Filament must still explain itself, because there is no answer to read and no client renders `max_tokens`.
    if (/~silentlimit\b/i.test(text)) return reply({ stopReason: "max_tokens" });
    // Two thought runs separated by a gap longer than the flush timer (400 ms) and by NO tool or text boundary, so
    // only the timer can split them: one thinking block each, not one merged block.
    if (/~idlegap\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "first run " } });
      await new Promise((r) => setTimeout(r, 700));
      notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "second run " } });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "after the gap" } });
      return reply({ stopReason: "end_turn" });
    }
    // Thinking as a model streams it: a chunk every 150 ms for over a second, never a gap of 400 ms, then text. Its
    // pieces must go out while it thinks, not in one lump when the text begins.
    if (/~steadythought\b/i.test(text)) {
      for (let i = 1; i <= 8; i++) {
        notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: `step${i} ` } });
        await new Promise((r) => setTimeout(r, 150));
      }
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "after steady thinking" } });
      return reply({ stopReason: "end_turn" });
    }
    // A turn that mixes ROUTED and BUILT-IN tool calls, for measuring the steering leak rate (P6). One call goes
    // through Filament's own MCP toolset (titled the way Claude Code titles MCP tools, so the listener can recognise
    // it) and two use the agent's built-ins — which is exactly what a model does when it half-obeys steering.
    if (/~leak\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "r1", title: "mcp__filament__Read", kind: "other", status: "in_progress", rawInput: { file_path: `${s.cwd}/README.md` } });
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "r1", title: "mcp__filament__Read", status: "completed" });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "b1", title: "Grep src", kind: "search", status: "completed" });
      notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "b2", title: "npm test", kind: "execute", status: "completed" });
      // Two updates for one call must not be counted as two calls: the leak rate is per call, not per event.
      notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "b2", status: "completed" });
      notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "leak check done " } });
      return reply({ stopReason: "end_turn" });
    }
    if (/~drip\b/i.test(text)) { const gate = process.env.FAKE_ACP_HOLD_GATE; const until = Date.now() + (Number(process.env.FAKE_ACP_DRIP_MS) || 60000); let n = 0; while (gate ? !existsSync(join(gate, "drip")) : Date.now() < until) { await new Promise((r) => setTimeout(r, 200)); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `tick ${++n} ` } }); } } // a steady stream, for looking at the live view
    for (const part of [`echo(${s.prompts.length}): `, text.slice(-60)]) notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: part } });
    if (process.env.FAKE_ACP_KEPT_ANSWER) {
      // `~keptcall`: a call of its own before its answer, by uuids of their own.
      if (/~keptcall\b/i.test(text)) {
        const n = s.prompts.length;
        raw({ type: "assistant", parent_tool_use_id: null, uuid: `call_${n}`, message: { id: `m_call_${n}`, role: "assistant", content: [{ type: "tool_use", id: `kc${n}`, name: "Read", input: {} }] } });
        raw({ type: "user", parent_tool_use_id: null, uuid: `res_${n}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `kc${n}`, content: "A" }] } });
      }
      s.answered = `ans_${s.prompts.length}`;
      raw({ type: "assistant", parent_tool_use_id: null, uuid: s.answered, message: { id: `m_${s.answered}`, role: "assistant", content: [{ type: "text", text: `echo(${s.prompts.length}): ${text.slice(-60)}` }] } });
    }
    if (/~rethink\b/i.test(text)) { notify(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "second thought, two lines\nline two\n" } }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "after rethink" } }); }
    // `~stophook` (FAKE_ACP_CLAUDE), or every turn under FAKE_ACP_STOP_HOOK: its Stop hook as its turn would end, as
    // Claude Code runs one after every turn — each reason it blocks with said back (` stop:<reason>`), the reply its model
    // gives it, before the hook is asked again.
    if (stopsHooked(text)) await stopHook(s, sessionId, (reason) => notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: ` stop:${reason}` } }));
    // `~reads <n>`: a file read whose result is n characters, and nothing said of the context or the turn's usage: an
    // agent that reports neither.
    const reads = /~reads (\d+)/i.exec(text);
    if (reads) { const n = Number(reads[1]); notify(sessionId, { sessionUpdate: "tool_call", toolCallId: "rd1", title: "Read big.txt", kind: "read", status: "pending", rawInput: { path: "big.txt" } }); notify(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "rd1", status: "completed", content: [{ type: "content", content: { type: "text", text: "lorem ipsum ".repeat(Math.ceil(n / 12)).slice(0, n) } }] }); notify(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: " read it all" } }); return reply({ stopReason: "end_turn" }); }
    // `~summed <n>`: the turn's usage alone, n input tokens summed over its model calls, and no count of the context.
    const summed = /~summed (\d+)/i.exec(text);
    if (summed) return reply({ stopReason: "end_turn", usage: { inputTokens: Number(summed[1]), outputTokens: 60, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: Number(summed[1]) + 60 } });
    // `~cachewrite`: the turn's usage, the cache it wrote too, and no count of the context (no `usage_update`).
    if (/~cachewrite\b/i.test(text)) return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 46, cachedReadTokens: 100, cachedWriteTokens: 2000, totalTokens: 2156 } });
    // `~counted <name>`: the turn's result names the models that counted it, as Claude's adapter and Gemini CLI do
    // (`_meta.quota.model_usage`): <name>, which read the conversation, and a helper that read little and wrote more.
    // What they spent joins the session's running total.
    const counted = /~counted (\S+)/i.exec(text);
    if (counted) {
      const model_usage = [
        { model: "helper-model", token_count: { inputTokens: 300, outputTokens: 60 } },
        { model: counted[1], token_count: { inputTokens: 10, outputTokens: 20, cachedInputTokens: 4990 } },
      ];
      for (const { model, token_count: t } of model_usage) spendInto(s, model, { inputTokens: t.inputTokens, outputTokens: t.outputTokens, cacheReadInputTokens: t.cachedInputTokens || 0 });
      // Its cycle's result, as every one of Claude's says it: its main loop's usage, and the session's running totals.
      raw({ type: "result", subtype: "success", is_error: false, origin: { kind: "human" }, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 4990, cache_creation_input_tokens: 0 }, modelUsage: structuredClone(s.modelsSpent) });
      return reply({ stopReason: "end_turn", usage: { inputTokens: 310, outputTokens: 80, cachedReadTokens: 4990, cachedWriteTokens: 0, totalTokens: 5380 }, _meta: { quota: { model_usage } } });
    }
    // `~subspent` (Claude's adapter): the turn's answer says its main loop's usage (`usage`, as Claude's SDK counts a
    // result's) and every model call's by model (`_meta.quota.model_usage`): the main loop's on claude-sonnet-5, and a
    // sub-agent's on claude-haiku-4-5.
    if (/~subspent\b/i.test(text)) {
      const model_usage = [
        { model: answersOn(s), token_count: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 1000, cachedWriteTokens: 0 } },
        { model: "claude-haiku-4-5", token_count: { inputTokens: 300, outputTokens: 60, cachedInputTokens: 0, cachedWriteTokens: 0 } },
      ];
      return reply({ stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 1000, cachedWriteTokens: 0, totalTokens: 1120 }, _meta: { quota: { model_usage } } });
    }
    // `~fell`: what its context holds falls from 60,000 to 10,000 tokens in the turn with no compaction said, as Gemini
    // CLI compresses its history (acp/updates.js takes it as one, inferred).
    if (/~fell\b/i.test(text)) {
      notify(sessionId, { sessionUpdate: "usage_update", used: 60000, size: 200000 });
      notify(sessionId, { sessionUpdate: "usage_update", used: 10000, size: 200000 });
      return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 20, cachedReadTokens: 9990, cachedWriteTokens: 0, totalTokens: 10020 } });
    }
    // `~first <input> <read> <write>` (FAKE_ACP_CLAUDE): the turn's model call counted as Claude's SDK message carries it —
    // its prompt's input, what it read from cache and what it wrote —, then the context as its adapter counts it. Read
    // before `~holds`, which a fresh session's seed may carry from an earlier turn.
    const first = /~first (\d+) (\d+) (\d+)/i.exec(text);
    if (claude && first) {
      const [input, read, wrote] = first.slice(1).map(Number);
      raw({ type: "assistant", parent_tool_use_id: null, message: { id: `msg_first${s.prompts.length}`, model: answersOn(s), role: "assistant", content: [{ type: "text", text: "counted" }], usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: wrote, output_tokens: 5 } } });
      notify(sessionId, { sessionUpdate: "usage_update", used: input + read + wrote + 5, size: 200000 });
      return reply({ stopReason: "end_turn", usage: { inputTokens: input, outputTokens: 5, cachedReadTokens: read, cachedWriteTokens: wrote, totalTokens: input + read + wrote + 5 } });
    }
    // `~holds <n>`: the context holds n tokens of its 200,000-token window as the turn ends, as Claude's adapter counts
    // it (`usage_update`): an agent's line and the resume question (AC5-3).
    const holds = /~holds (\d+)/i.exec(text);
    if (holds) { notify(sessionId, { sessionUpdate: "usage_update", used: Number(holds[1]), size: 200000 }); return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 20, cachedReadTokens: Number(holds[1]) - 10, cachedWriteTokens: 0, totalTokens: Number(holds[1]) + 20 } }); }
    // `~window <n>`: the turn ends with the agent naming its window, n tokens (`usage_update`'s size, as Claude's adapter
    // says it): Filament's window for the model from then on, and the agent's other accounts' until they name theirs.
    const window = /~window (\d+)/i.exec(text);
    if (window) { notify(sessionId, { sessionUpdate: "usage_update", used: 1200, size: Number(window[1]) }); return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 20, cachedReadTokens: 1190, cachedWriteTokens: 0, totalTokens: 1220 } }); }
    // `~ran` (FAKE_ACP_CLAUDE): a call of the main loop on claude-sonnet-5, and with `~sub` a sub-agent's on
    // claude-haiku-4-5 too, as Claude's SDK and adapter tell them. The cycle's result names its run — its Claude session
    // and its place among the run's results (`result_index`) — its main loop's usage, and the session's running totals,
    // by model and at the API's prices (`modelUsage`, `total_cost_usd`), which the adapter says as the session's cost.
    // The answer's rows are what the result added to the reading before it, or, for the first result of a query that
    // resumed the session (`loaded`), the main loop's alone (the adapter's `resumedFirstResultModelUsage`). `~fresh`
    // first: the query restarts in a fresh context, as the adapter restarts one when a plan is accepted with one — a
    // Claude session of its own, its totals and its results' count from nothing. `~dear`: the main loop's call costs 0.12.
    // `~planfresh`: a cycle of 0.0309 runs in the query first, its result said, before the query restarts so — a plan
    // accepted with a fresh context mid-turn — and the turn's answer carries both cycles' usage, as the adapter's does.
    if (claude && /~ran\b/i.test(text)) {
      /** @type {any} */
      let carried = null;
      if (/~planfresh\b/i.test(text)) {
        const was = structuredClone(s.modelsSpent || {});
        const first = { inputTokens: 10, outputTokens: 46, cacheReadInputTokens: 100, cacheCreationInputTokens: 2000 };
        spendInto(s, answersOn(s), first);
        const cost = costSoFar(s, 0.0309);
        const loop = { input_tokens: 10, output_tokens: 46, cache_read_input_tokens: 100, cache_creation_input_tokens: 2000 };
        raw({ type: "assistant", parent_tool_use_id: null, message: { id: `msg_plan${s.prompts.length}`, model: answersOn(s), role: "assistant", content: [{ type: "text", text: "planned" }], usage: loop } });
        raw({ type: "result", subtype: "success", is_error: false, origin: { kind: "human" }, session_id: s.claudeId || sessionId, result_index: s.results || 0, total_cost_usd: cost.amount, usage: loop, modelUsage: structuredClone(s.modelsSpent) });
        notify(sessionId, { sessionUpdate: "usage_update", used: 2156, size: 200000, cost });
        carried = s.loaded && !s.results ? { [answersOn(s)]: first } : grewSince(s.modelsSpent, was);
      }
      if (/~fresh\b|~planfresh\b/i.test(text)) Object.assign(s, { claudeId: `fresh_${Math.random().toString(36).slice(2, 10)}`, costSpent: 0, modelsSpent: {}, results: 0, loaded: false });
      const main = { inputTokens: 10, outputTokens: 46, cacheReadInputTokens: 100, cacheCreationInputTokens: 2000 };
      const before = structuredClone(s.modelsSpent || {});
      spendInto(s, answersOn(s), main);
      let usd = /~dear\b/i.test(text) ? 0.12 : 0.0309;
      if (/~sub\b/i.test(text)) {
        spendInto(s, "claude-haiku-4-5", { inputTokens: 300, outputTokens: 60, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
        usd += 0.0006;
      }
      const cost = costSoFar(s, usd);
      const loop = { input_tokens: 10, output_tokens: 46, cache_read_input_tokens: 100, cache_creation_input_tokens: 2000 };
      raw({ type: "assistant", parent_tool_use_id: null, message: { id: `msg_ran${s.prompts.length}`, model: answersOn(s), role: "assistant", content: [{ type: "text", text: "ran" }], usage: loop } });
      const index = s.results || 0;
      raw({ type: "result", subtype: "success", is_error: false, origin: { kind: "human" }, session_id: s.claudeId || sessionId, result_index: index, total_cost_usd: cost.amount, usage: loop, modelUsage: structuredClone(s.modelsSpent) });
      notify(sessionId, { sessionUpdate: "usage_update", used: 2156, size: 200000, cost });
      const rows = s.loaded && index === 0 ? { [answersOn(s)]: main } : grewSince(s.modelsSpent, before);
      for (const [model, t] of Object.entries(carried || {})) rows[model] = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v + (rows[model]?.[k] || 0)]));
      s.results = index + 1;
      const model_usage = Object.entries(rows).map(([model, t]) => ({ model, token_count: { inputTokens: t.inputTokens, outputTokens: t.outputTokens, cachedInputTokens: t.cacheReadInputTokens, cachedWriteTokens: t.cacheCreationInputTokens } }));
      const cycles = carried ? 2 : 1;
      return reply({ stopReason: "end_turn", usage: { inputTokens: 10 * cycles, outputTokens: 46 * cycles, cachedReadTokens: 100 * cycles, cachedWriteTokens: 2000 * cycles, totalTokens: 2156 * cycles }, _meta: { quota: { model_usage } } });
    }
    // `~priced`: the turn's usage and its price at the API's rates, as Claude's adapter tells them (`total_cost_usd`).
    if (/~priced\b/i.test(text)) { notify(sessionId, { sessionUpdate: "usage_update", used: 2156, size: 200000, cost: costSoFar(s, 0.0309) }); return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 46, cachedReadTokens: 100, cachedWriteTokens: 2000, totalTokens: 2156 } }); }
    if (process.env.FAKE_ACP_CONFIG) { notify(sessionId, { sessionUpdate: "usage_update", used: 24627, size: 200000, cost: costSoFar(s, 0.0309) }); return reply({ stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 46, cachedReadTokens: 100, cachedWriteTokens: 24471, totalTokens: 24627 }, _meta: { quota: { model_usage: [{ model: answersOn(s), token_count: { inputTokens: 10, outputTokens: 46, cachedInputTokens: 100, cachedWriteTokens: 24471 } }] } } }); }
    return reply({ stopReason: "end_turn" });
  }
  // FAKE_ACP_UNKNOWN_LATE_MS: said that late, as an agent's that is slow to read what it is sent.
  if (process.env.FAKE_ACP_UNKNOWN_LATE_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_ACP_UNKNOWN_LATE_MS)));
  write({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `unknown method ${m.method}` } });
}

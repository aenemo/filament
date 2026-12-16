// @ts-check
// A sub-agent registry with no app behind it (HarnessV3-AtHome P2 step 4): a scripted host serves each sub-agent's run
// as turn.js does — attach, then finish before the reply — at the test's word, and the main agent's turn is its door,
// as turn.js opens it. What reached a run's mailbox, what the registry put on the events feed and what it logged are
// kept for the test to read.
import { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSubagentRegistry } from "../../src/app/agent/subagents.js";
import { until } from "./wait.js";
import { removeTreeSync } from "../../src/files/remove-tree.js";

/** @type {string[]} */
const made = [];
after(() => {
  for (const d of made)
    try {
      removeTreeSync(d);
    } catch {}
});

/** A promise and the hand that settles it. */
export const deferred = () => {
  /** @type {(v?: any) => void} */
  let resolve = () => {};
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

/** A clock the test moves, from 1000 (`to`), and the timers a registry set (`later`), which the test fires. */
export const heldTime = () => {
  let at = 1000;
  /** @type {{ fn: () => void, ms: number }[]} */
  const timers = [];
  return { now: () => at, later: (/** @type {() => void} */ fn, /** @type {number} */ ms) => void timers.push({ fn, ms }), timers, to: (/** @type {number} */ t) => void (at = t) };
};

/**
 * One run of a worker, as the scripted host serves it: it attaches when the test says, and ends as the test says — or
 * the host refuses it before its loop runs, in words, the way a host that cannot start answers. A stop before it
 * attaches cuts its request, as fetch does. `body`: what the registry sent its host — its first message among it.
 * A run that failed may say why, in one shape (`failure`, core/failure.js) — on its provider, with its cause.
 * @typedef {{ id: string, runId: string, body: any, attach: () => void, finish: (end: { status: string, report: string, stoppedBy?: string, error?: string, failure?: import("../../src/core/failure.js").Failure }) => void, refuse: (text: string) => void }} HostRun
 */
/**
 * A registry over a folder whose front door is the scripted host. `client`: the session's client — a harness session's
 * workers ask the developer, another client's cannot. `logless`: Filament keeps no run log, so no run has a mailbox.
 * `now` is the registry's clock, and `later` its timer, when a test holds time; what it puts on the events feed is
 * kept in `published`. `runlog`: the run log keeps each run's events, as Filament's does — `log(runId, event)` writes
 * one, numbered, and a message steered into a run is its `steer` event. `sub`: the session's own `subagents` settings, over the helper's; `card`: the card
 * store's card for a tag, where it is not a shipped card (TG2-D47: a card may name its model); `facts`: a model's limit
 * and why it cannot run, as the pool reads them (HarnessV4_Tasks E15 step 8); `problem`: why a model cannot run an
 * agent now, as a follow-up and the pool read it where `facts` says nothing (a provider that cannot serve, TG2-D54).
 * `extra`: more of the registry's context — a model named as a person says it, its efforts and the list of models
 * (HarnessV4_Tasks E23: `chooseModel`, `effortOf`, `modelList`); `slots`: each model's number across Filament (core/slots.js);
 * `engine`: the session's own `engine` settings; `model`: its own `model`
 * settings (the main agent's effort, which a launch that names none runs at); `rules`: Filament's rules (the effort
 * suffixes a name may spell); `dataDir`: Filament's data folder, which a call's `attach` never reads from;
 * `keptChars`: the ended conversations' budget.
 * @param {{ client?: string, logless?: boolean, runlog?: boolean, now?: () => number, later?: ((fn: () => void, ms: number) => void) | null, sub?: Record<string, unknown>, card?: ((tag: string) => any) | null, facts?: ((model: string) => import("../../src/core/pool.js").ModelFacts) | null, problem?: ((model: string) => string | null) | null, extra?: Record<string, any>, slots?: any[], engine?: Record<string, unknown> | null, model?: Record<string, unknown> | null, rules?: Record<string, unknown> | null, dataDir?: string | null, keptChars?: number }} [o]
 */
export const watched = ({ client = "harness", logless = false, runlog = false, now = () => 1000, later = null, sub = {}, card = null, facts = null, problem = null, extra = {}, slots = [], engine = null, model = null, rules = null, dataDir = null, keptChars = undefined } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "filament-watch-"));
  made.push(dir);
  /** @type {{ runId: string, kind: string, text: string, from: string }[]} */
  const steers = [];
  /** @type {string[]} */
  const logs = [];
  /** Why a run's mailbox refuses what is steered into it, while it does. @type {string | null} */
  let refusing = null;
  /** @type {HostRun[]} */
  const served = [];
  /** @type {{ topic: string, e: any }[]} */
  const published = [];
  /** Each run's events, and who reads them as they come. @type {Map<string, { events: any[], readers: Set<(e: any) => void> }>} */
  const kept = new Map();
  /** @param {string} runId */
  const logOf = (runId) => kept.get(runId) || /** @type {any} */ (kept.set(runId, { events: [], readers: new Set() }).get(runId));
  /** One event of a run, as the run log keeps it: its number and time are the log's, over any the payload carried. @param {string} runId @param {any} e */
  const log = (runId, e) => {
    const l = logOf(runId);
    const evt = { ...e, n: l.events.length + 1, ts: now() };
    l.events.push(evt);
    for (const fn of [...l.readers]) fn(evt);
    return evt;
  };
  /** @type {ReturnType<typeof createSubagentRegistry>} */
  const registry = createSubagentRegistry({
    config: () => ({ agentLoop: { subagents: { slots } }, ...(rules ? { rules } : {}) }),
    log: (level, msg) => logs.push(`${level} ${msg}`),
    events: { publish: (topic, e) => published.push({ topic, e }) },
    runs: logless
      ? null
      : /** @type {any} */ ({
          steer: (/** @type {string} */ runId, /** @type {any} */ m) => {
            if (refusing) return { ok: false, error: refusing };
            steers.push({ runId, kind: m.kind, text: m.text, from: m.from });
            if (runlog) log(runId, { type: "steer", id: `s${steers.length}`, kind: m.kind, text: m.text, from: m.from, at: now(), state: "queued" });
            return { ok: true };
          },
          ...(runlog
            ? {
                events: (/** @type {string} */ runId, /** @type {{ since?: number, limit?: number }} */ { since = 0, limit = 5000 } = {}) => (kept.has(runId) ? { events: logOf(runId).events.filter((e) => e.n > since).slice(0, limit) } : null),
                subscribe: (/** @type {string} */ runId, /** @type {(e: any) => void} */ fn) => {
                  logOf(runId).readers.add(fn);
                  return () => void logOf(runId).readers.delete(fn);
                },
              }
            : {}),
        }),
    now,
    ...(later ? { later } : {}),
    ...(dataDir ? { dataDir } : {}),
    ...(keptChars != null ? { keptChars } : {}),
    context: {
      settings: () => ({ subagents: { pool: [{ model: "", seats: 8 }], worktree: false, ...sub }, loop: { permissions: "edit" }, ...(engine ? { engine } : {}), ...(model ? { model } : {}) }),
      session: () => ({ cwd: dir, model: "m-session", projectId: null, client }),
      ...(card ? { card } : {}),
      ...(facts ? { modelFacts: facts } : {}),
      view: async () => null,
      brief: async () => null,
      modelProblem: problem || (() => null),
      mark: () => null,
      folderProblem: () => null,
      ...extra,
    },
    call: async ({ body, headers = {}, signal = null }) => {
      const id = String(headers["x-filament-subagent"]);
      const runId = `run-${served.length + 1}`;
      const start = deferred();
      const end = deferred();
      served.push({ id, runId, body, attach: () => start.resolve(), finish: (e) => end.resolve(e), refuse: (text) => start.resolve(text) });
      const cut = new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("This operation was aborted", "AbortError")), { once: true }));
      const refused = await Promise.race([start.promise, cut]);
      if (typeof refused === "string") return { ok: true, status: 200, json: { content: [{ type: "text", text: refused }] }, id: runId, upstream: "m", retryAfter: null, shouldRetry: null };
      registry.attach(id, runId);
      const e = await end.promise;
      registry.finish(id, { status: e.status, error: e.error ?? null, report: e.report, stoppedBy: e.stoppedBy ?? null, ...(e.failure ? { failure: e.failure } : {}), convo: [...body.messages, { role: "assistant", content: [{ type: "text", text: e.report }] }], rounds: 2, toolCalls: 1, tokensIn: 1, tokensOut: 1, spentUsd: 0, roundIds: [runId] });
      return { ok: true, status: 200, json: { content: [{ type: "text", text: e.report }] }, id: runId, upstream: "m", retryAfter: null, shouldRetry: null };
    },
  });
  /** The run the host was asked for nth, once it is. @param {number} n */
  const run = async (n) => {
    await until(() => served.length >= n, `run ${n} to be asked for`);
    return served[n - 1];
  };
  /** From now on, a run's mailbox refuses what is steered into it, with these words. @param {string} why */
  const refuseSteers = (why) => {
    refusing = why;
  };
  return { registry, steers, logs, published, run, dir, refuseSteers, log, readers: (/** @type {string} */ runId) => logOf(runId).readers.size, events: (/** @type {string} */ runId) => [...logOf(runId).events] };
};

/**
 * The main agent's turn on a registry — its door, as turn.js opens it — and its agent tool's calls: the loop's, or a
 * coding agent's (`coder`), whose launches go to the background. `timeline`: what reached the turn.
 * @param {ReturnType<typeof watched>} w @param {{ coder?: boolean, mode?: import("../../src/app/agent/prompt.js").PermissionMode | null, runId?: string }} [o]
 */
export const turnOf = (w, { coder = false, mode = "edit", runId = "turn-1" } = {}) => {
  /** @type {any[]} */
  const timeline = [];
  const door = w.registry.openTurn({ chainId: "c1", runId, cwd: w.dir, mode, model: "m-main", thinking: null, fork: null, emit: (e) => timeline.push(e), round: () => 2 });
  let n = 0;
  /** @param {any} input */
  const call = (input) => door.subagents.run({ id: `tu-${++n}`, input: { description: "Fix the parser", ...(coder ? { run_in_background: true } : {}), ...input }, emit: () => {}, signal: /** @type {any} */ (null), coder });
  return { door, call, timeline };
};

/**
 * A sub-agent the main agent launched in the background, its run attached: the host's `n`th.
 * @param {ReturnType<typeof watched>} w @param {ReturnType<typeof turnOf>} t @param {number} [n] @param {any} [more]
 */
export const launched = async (w, t, n = 1, more = {}) => {
  const out = /** @type {any} */ (await t.call({ prompt: "fix parse() for an empty file", run_in_background: true, ...more }));
  assert.equal(out.ok, true, out.text);
  const r = await w.run(n);
  const id = r.id;
  r.attach();
  await until(() => w.registry.get(id)?.runId === r.runId, "its run to attach");
  return { id, r };
};

// @ts-check
// The signs that an agent drifts from its work, said to it as it works (the owner's of 11-10: state signals only, no
// step counter; FabeleHelper's ranked list of 11-10): read off what its calls did, never off its words, and each said
// once. The same for Filament's loop and a coding agent (checkpoint.js "action"), as Filament's words in its brackets:
// the loop's no longer ride inside a call's result, but follow the round's results, where memory tells a block that
// opens "[Filament:" from the person's words (memory/brain.js `isFilamentText`; the harness article audit of 12-10). Pure.

/** How many failed runs of the same command in a row, with nothing changed between, make it a sign. */
export const FAILS_AGAIN = 3;
/**
 * How many files the agent's own edits change while its checklist, with work still open on it, stands still, before
 * that is a sign (d-stale): files, never steps — a long stretch of reading moves no file (the owner's of 11-10).
 */
export const STALE_FILES = 3;

/**
 * What a turn's drift watch remembers.
 * @typedef {object} DriftState
 * @property {string} command  the command that failed last, as it is counted (`runKey`); "" once anything changed since
 * @property {number} fails  its failed runs in a row
 * @property {Set<string>} said  the commands it was told of, each once a turn
 * @property {Map<string, string>} sinceList  the files its edits changed since its checklist last moved, by key, each as
 *   its call named it
 * @property {boolean} staleTold  told its checklist stood still, since the list last moved
 * @property {Map<string, Refused>} refused  a call of Filament's own tools refused in the same words again (d-refused),
 *   by its key (`refusalKey`)
 */

/**
 * A refusal counted (d-refused): the tool that refused, how many times in a row, and the round of the last, where the
 * agent has rounds (calls of one round, sent before any answer came, count once).
 * @typedef {{ tool: string, n: number, round: number | null }} Refused
 */

/**
 * A drift watch as plain data, for a turn that pauses to go on from (`driftKept`, `newDriftState`).
 * @typedef {{ command: string, fails: number, said: string[], sinceList: [string, string][], staleTold: boolean, refused?: [string, Refused][] }} DriftKept
 */

/**
 * A turn's drift watch: a new one, or one going on from where a paused turn left it (`driftKept`) — a permission's
 * answer moves no file and no checklist, and runs no command of its own.
 * @param {Partial<DriftKept> | null} [from] @returns {DriftState}
 */
export const newDriftState = (from = null) => ({
  command: typeof from?.command === "string" ? from.command : "",
  fails: Number.isFinite(from?.fails) && Number(from?.fails) > 0 ? Math.floor(Number(from?.fails)) : 0,
  said: new Set(Array.isArray(from?.said) ? from.said.map(String) : []),
  sinceList: new Map(Array.isArray(from?.sinceList) ? from.sinceList.filter((e) => Array.isArray(e) && e.length === 2).map(([k, p]) => /** @type {[string, string]} */ ([String(k), String(p)])) : []),
  staleTold: from?.staleTold === true,
  refused: new Map(Array.isArray(from?.refused) ? from.refused.filter((e) => Array.isArray(e) && e.length === 2 && e[1] && typeof e[1].tool === "string").map(([k, r]) => /** @type {[string, Refused]} */ ([String(k), { tool: r.tool, n: Math.max(1, Math.floor(Number(r.n) || 1)), round: Number.isFinite(r.round) ? Number(r.round) : null }])) : []),
});

/** A drift watch as plain data (`DriftKept`). @param {DriftState} state @returns {DriftKept} */
export const driftKept = (state) => ({ command: state.command, fails: state.fails, said: [...state.said], sinceList: [...state.sinceList], staleTold: state.staleTold, refused: [...state.refused] });

/** A command as it is counted: its words, their blanks as one. @param {unknown} command */
const commandKey = (command) => String(command ?? "").trim().replace(/\s+/g, " ");

/**
 * A run as it is counted: its command, and where it ran, as its call says it — Codex names the folder of each command,
 * and `npm test` failing in three packages is three commands, not one that failed three times (the review of 11-11).
 * "" for no command. @param {unknown} command @param {unknown} where
 */
const runKey = (command, where) => {
  const c = commandKey(command);
  const at = String(where ?? "").trim();
  return c && at ? `${at}\n${c}` : c;
};

/**
 * Something that may change a file ran: a write, an edit, another command — whatever failed may pass now, and the count
 * starts again. Only reads between keep it.
 * @param {DriftState} state
 */
export const driftChanged = (state) => {
  state.command = "";
  state.fails = 0;
};

/**
 * A command ran to its end (d-fails): whether it failed a third time in a row with nothing changed between — true once a
 * turn for each command. One that passed, another command, or the same one somewhere else (`where`: the folder, or the
 * machine and folder, its call names; "" where it names none) starts the count again: each may have changed a file.
 * @param {DriftState} state @param {unknown} command @param {boolean} failed @param {unknown} [where]
 */
export function failedAgain(state, command, failed, where = "") {
  const key = runKey(command, where);
  if (!key || !failed) {
    driftChanged(state);
    return false;
  }
  state.fails = state.command === key ? state.fails + 1 : 1;
  state.command = key;
  if (state.fails < FAILS_AGAIN || state.said.has(key)) return false;
  state.said.add(key);
  return true;
}

/** A command as a line names it: its first 200 characters. @param {unknown} command */
const shown = (command) => {
  const c = commandKey(command);
  return c.length > 200 ? `${c.slice(0, 200)}…` : c;
};

/**
 * The line for a command that failed again with nothing changed (`failedAgain`). It says what Filament saw, and no
 * more: a change it has no sight of — a service that came up, a file another program wrote — may let the next run pass,
 * so the words promise no outcome (the review of 11-11).
 * @param {unknown} command
 */
export const failingLine = (command) =>
  `[Filament: \`${shown(command)}\` failed a third time in a row, and nothing Filament saw changed between them. Before you run it again, find the cause — read what it said, and the code it names — and where you cannot, say so to the person.]`;

/** How many refusals of a call in the same words make it a sign (d-refused); said again at each doubling. */
export const REFUSED_AGAIN = 2;
/** The refusals a turn remembers at most: the oldest goes. */
const REFUSALS_KEPT = 50;

/** A call's action, as its line names it: a word of 30 characters at most. @param {unknown} action */
const actionOf = (action) => (typeof action === "string" ? action.trim().slice(0, 30) : "");

/**
 * A refusal as it is counted: the tool, the call's action and the words, without what names the call's own things —
 * quoted text, ids, numbers — so a call refused again for the same reason about another task is the same refusal.
 * @param {string} tool @param {unknown} action @param {unknown} words
 */
const refusalKey = (tool, action, words) =>
  `${tool}\n${actionOf(action)}\n${String(words ?? "").replace(/`[^`]*`|"[^"]*"|“[^”]*”|\S*\d\S*/g, "").replace(/\s+/g, " ").trim().slice(0, 400)}`;

/**
 * A call of Filament's own tools ended (d-refused, the P0 handoff of 12-19, item 8): refused (`refusal`, its words),
 * or not (null). Whether it was refused in these words before with nothing of the tool's passing between, which may
 * have changed what it was refused for — another refusal of the tool between is no pass: an agent may go back and forth
 * between two wrong calls — for the REFUSED_AGAIN-th time, or a doubling of it: the count then, else 0. The calls of
 * one round, the loop's model's reply, count once (`round`); null where none is known: a coding agent's calls reach
 * Filament one by one, whatever reply they came in, and each counts. Only Filament's own tools are counted: a
 * command, a file, the web and another server's tool fail by what they met. A sign is advice and no more: the turn goes
 * on until its agent ends it (the owner's of 12-19).
 * @param {DriftState} state @param {string} tool @param {unknown} action @param {string | null} refusal
 * @param {number | null} [round]
 */
export function refusedAgain(state, tool, action, refusal, round = null) {
  const name = String(tool || "");
  if (!name) return 0;
  if (refusal == null) {
    for (const [k, r] of state.refused) if (r.tool === name) state.refused.delete(k);
    return 0;
  }
  const key = refusalKey(name, action, refusal);
  const was = state.refused.get(key);
  if (was && round != null && was.round === round) return 0;
  const n = (was?.n ?? 0) + 1;
  state.refused.delete(key);
  state.refused.set(key, { tool: name, n, round });
  if (state.refused.size > REFUSALS_KEPT) state.refused.delete(/** @type {string} */ (state.refused.keys().next().value));
  return n >= REFUSED_AGAIN && Number.isInteger(Math.log2(n / REFUSED_AGAIN)) ? n : 0;
}

/**
 * The line for a call refused again in the same words (`refusedAgain`). It steers and no more: a refusal that names a
 * field or gives the call's form is followed; one that says to wait, or that what the call named is gone or not the
 * agent's to do, is left for other work or the person.
 * @param {string} tool @param {unknown} action @param {number} n
 */
export const refusalLine = (tool, action, n) =>
  `[Filament: your \`${tool}${actionOf(action) ? ` ${actionOf(action)}` : ""}\` call was refused ${n === 2 ? "twice" : `${n} times`} in the same words, with no ${tool} call passing between. Read why before you send it again: where it names a field or gives the call's form, send it that way; where it says to wait, or that what you named is gone or not yours to do, go on with other work, or tell the person.]`;

/**
 * Whether a change of the file `key` names is the turn's second: the moment the unplanned line is judged at, once a
 * turn (app/agent/tools.js `UNPLANNED_LINE`, the owner's of 11-09). `changed`: the files the agent's own edits changed
 * in the turn so far, by key, which this one joins — the loop's and a coding agent's turn each keep their own, and ask
 * here (the review of 11-11: the count was written twice). A file changed again is no second one, and past the second
 * none is asked. @param {Set<string>} changed @param {string} key  one key a file, however its call spelled it
 */
export const changedSecond = (changed, key) => {
  if (!key || changed.size >= 2) return false;
  const had = changed.size;
  changed.add(key);
  return changed.size > had && changed.size === 2;
};

/**
 * The agent's checklist moved — a list sent, a task ticked (d-stale): the files count from it again, and a list that
 * stands still again may be told again.
 * @param {DriftState} state
 */
export const listMoved = (state) => {
  state.sinceList.clear();
  state.staleTold = false;
};

/**
 * A file the agent's own edit changed (d-stale): whether its checklist has stood still, with work open on it, while
 * STALE_FILES files changed — true once until the list moves. A file changed again is no new one. `open`: how many of
 * the list's items are doing or pending, asked only once the files reach the count; 0 where there is no list.
 * @param {DriftState} state @param {string} key  one key a file, however its call spelled it @param {string} path  as the call named it
 * @param {() => number} open
 */
export function listStale(state, key, path, open) {
  if (!key) return false;
  if (!state.sinceList.has(key)) state.sinceList.set(key, path);
  if (state.staleTold || state.sinceList.size < STALE_FILES || !(open() > 0)) return false;
  state.staleTold = true;
  return true;
}

/** Words every stale checklist's line holds: what a reader looks for. */
export const STALE_MARK = "Tick what is done, or clean the list";

/**
 * The line for a checklist that stood still while files changed (`listStale`): the files it names, the first three, and
 * how many of its items are still doing or pending.
 * @param {{ files: readonly string[], open: number }} o
 */
export const staleListLine = ({ files, open }) => {
  const named = `${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}`;
  return `[Filament: your checklist has not moved while you changed ${files.length} files (${named}), and ${open} of its items ${open === 1 ? "is" : "are"} still doing or pending. ${STALE_MARK} where it no longer matches the work; where it does, go on.]`;
};

/** A task's name as a line names it: its first 80 characters. @param {string} name */
const named = (name) => (name.length > 80 ? `${name.slice(0, 80)}…` : name);

/**
 * The line for a file the agent changed outside every open task's writes, while tasks of its own that named writes run
 * (d-writes; graph-runner `outside`): said once a task.
 * @param {{ path: string, tasks: readonly { id: string, name: string, writes: readonly string[] }[] }} o
 */
export const outsideLine = ({ path, tasks }) => {
  const one = tasks.length === 1;
  const on = tasks.map((t) => `${t.id} "${named(t.name)}", whose writes are ${t.writes.slice(0, 3).join(", ")}${t.writes.length > 3 ? ` and ${t.writes.length - 3} more` : ""}`).join("; ");
  return `[Filament: you changed ${path}, which no open task's writes name, while you are on ${on}. Where the work grew, name it in a task's writes or add a task for it (tasks change, tasks add); where it did not, go back to ${one ? `${tasks[0].id}'s` : "their"} own files.]`;
};

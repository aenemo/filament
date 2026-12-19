// @ts-check
// The commands `filament` runs against the Filament that runs (the owner's of 11-05): each its usage, its line for
// `--help`, more words for `filament help <command>`, and its run — the admin API over loopback (client.js), its words
// for a person, `--json` for a script, and its exit code (client.js `EXIT`). The guided first run is setup.js.
import { resolve } from "node:path";
import { BTW_WORD, joinChatWords, parseSubagentCommand } from "../app/commands/parse.js";
import { CliError, EXIT, connect, whereFilament } from "./client.js";
import { connectRemote, connectTo, disconnect, machineOf, readRemotes, remoteNamed, shownRemote } from "./remotes.js";
import { askChoice, askLine, askYes, readAll } from "./ask.js";
import { accountFlag, accountLabel, accountOf, accountWord, accountsNamed, addKey, flagValue, limitsOf, named, openPage, runAccount, signIn, signedInOf, signedInWords, tryKey } from "./flows.js";
import { savedTools, savedTurn, toolLine, toolSummary } from "./chat-tools.js";
import { cacheLine, savedCache } from "./chat-cache.js";
import { accountOrder } from "./account-order.js";
import { learningModels, learningWords, modelWords, setLearningModel } from "./memory.js";
import { runSetup } from "./setup.js";
import { runService, startUnit, underSystemd } from "./service.js";
import { runUpdate } from "./update.js";
import { pageLabelOf } from "../services/machine.js";
import { cut } from "../core/text.js";
import { SET_USAGE, SHOW_USAGE, envPassLines, newChatModelNow, projectOf, runSet, runShow } from "./set.js";
import { AGENTS_USAGE, runAgents } from "./library.js";
import { CONNECTORS_USAGE, FLOWS_USAGE, PLUGINS_USAGE, SKILLS_USAGE, runConnectors, runFlows, runPlugins, runSkills } from "./library-tools.js";
import { ROUTES_USAGE, runKeySet, runKeyShow, runRoutes } from "./provider-tools.js";
import { SPACE_USAGE, runSpace } from "./space-tools.js";
import { chatWorktree, CHECKOUT_WAIT, REPOSITORIES_HELP, REPOSITORIES_USAGE, runRepositories } from "./repositories.js";
import { THREADS_USAGE, runThreads } from "./thread-tools.js";
import { DESK_USAGE, runDesk } from "./desk-tools.js";

/**
 * What a command is given: the words after its name, the flags, the data folder, the terminal, and where it writes —
 * a line (`out`), a line on stderr (`err`), words as they come (`write`, a reply streamed) —, and its Ctrl+C (`signal`).
 * @typedef {{ words: string[], flags: Record<string, string | true>, dataDir: string, term: import("./ask.js").Term, out: (s: string) => void, err: (s: string) => void, write: (s: string) => void, signal?: AbortSignal, quietMs?: number, runtime: import("../core/runtime.js").Runtime, spawn: typeof import("node:child_process").spawn }} Run
 * @typedef {{ name: string, usage: string, summary: string, more?: string, run: (r: Run) => Promise<number | void> }} Command
 */

/** The answer as JSON, where `--json` asks it. @param {Run} r @param {any} value */
const json = (r, value) => (r.flags.json === true ? (r.out(JSON.stringify(value, null, 2)), true) : false);

/** What a Filament's state says started it where its service runs it: systemd's unit, or the runner of a Windows host's scheduled task or a Mac's launchd. */
const SERVICES = ["systemd", "service"];

/** The service a supervisor names, in words: the runner's by the system its state says it runs on. @param {unknown} by @param {any} [state] */
const serviceName = (by, state) => (by !== "service" ? "systemd" : /^mac/i.test(String(state?.system?.os || "")) ? "launchd" : "its scheduled task");

/**
 * Remote repository commands without --folder use the newest chat's folder there.
 * @param {any} client
 */
async function folderThere(client) {
  /** @type {any[]} */
  const list = (await client.get("/memory/sessions?limit=1&client=harness")).sessions || [];
  const cwd = String(list[0]?.cwd || "").trim();
  if (!cwd) throw new CliError(`name the folder on ${client.remote.name} the chat works in: --folder <path there>`, EXIT.usage);
  return cwd;
}

/** The folder a new chat starts in, on the machine it runs on. @param {Run} r @param {any} client @param {boolean} worktree */
async function chatFolder(r, client, worktree) {
  if (r.flags.folder !== undefined) {
    const folder = need(flagValue(r.flags, "folder").trim(), "chat --folder <path> <message>");
    return client.remote ? folder : resolve(folder);
  }
  if (worktree) return client.remote ? folderThere(client) : process.cwd();
  const outside = await client.post("/memory/projects/everything", {});
  if (!outside?.cwd) throw new CliError("No Project has no working folder on this machine. Choose one with --folder <path>.");
  return outside.cwd;
}

const WORKER_USAGE = "chats workers <id> [<choice> (--model <name> [--confirm <version>] | --cancel)]";

/** @param {Run} r @param {any} client @param {string} id */
async function chatWorkers(r, client, id) {
  const { flags, words } = r;
  const choice = words[2];
  const model = flagValue(flags, "model").trim();
  const confirm = flagValue(flags, "confirm").trim();
  const cancel = flags.cancel === true;
  if (!/^[\w-]{1,64}$/.test(id) || words.length > 3 ||
      (flags.cancel !== undefined && !cancel) || (flags.model !== undefined && !model) ||
      (flags.confirm !== undefined && !confirm) || (confirm && !model) ||
      (words.length === 2 ? cancel || model : !/^wc_[a-f0-9]{16}$/.test(choice) || cancel === !!model))
    throw new CliError(`usage: filament ${WORKER_USAGE}`, EXIT.usage);
  const base = `/sessions/${id}/worker-choices`;
  if (!choice) {
    const { choices } = await client.get(base);
    if (json(r, choices)) return;
    if (!choices.length) return r.out("No worker history decisions in this chat.");
    for (const c of choices) r.out(`${c.id}  ${c.state}  ${c.description} · ${c.account} · ${c.model}${c.writes ? " · can edit" : ""}${c.agent ? " · " + c.agent : ""}${c.error ? " · " + c.error : ""}`);
    return;
  }
  const at = base + "/" + choice;
  if (!cancel && !confirm) {
    const plan = await client.get(at + "?model=" + encodeURIComponent(model));
    if (json(r, plan)) return;
    const t = plan.target;
    r.out(`${plan.choice.description} · ${plan.choice.writes ? "can edit" : "no edits retained"}\n${t.account} · ${t.model}${t.history ? " · " + t.history + " Codex history" : ""}`);
    if (t.chatChanged) r.out("The chat has newer messages. Check them before starting this worker.");
    r.out(`This worker only. Check the account and any charges before starting. To start, repeat with --confirm ${t.version}`);
    return;
  }
  let result;
  try {
    result = await client.post(at, cancel ? { answer: "cancel" } : { answer: "start", model, version: confirm });
  } catch (/** @type {any} */ e) {
    if (cancel || client.remote || e.status !== 403 || e.body?.press !== true) throw e;
    const review = `[Review worker](chat:${id})`;
    if (!json(r, { id, choice, model, needsPerson: true, review }))
      r.out(`No worker started. Ask the person to review ${model} in this chat.\n${review}`);
    return EXIT.needsPerson;
  }
  const c = result.choice;
  if (!json(r, result)) r.out(cancel ? `Cancelled ${choice}.` : `Started ${c.agent} on ${c.account} · ${c.model}.`);
}

const MOVE_USAGE = "chats move <id> (--project <id|name|folder> [--lead <chat>] | --outside | --undo) [--confirm <value>]";

/** @param {any} client @param {string} id */
async function chatRow(client, id) {
  if (!/^[\w-]{1,64}$/.test(id)) throw new CliError("Give one chat id from filament chats.", EXIT.usage);
  const page = await client.get(`/memory/sessions?client=harness&outside=1&ids=${encodeURIComponent(id)}`);
  const row = page.sessions?.find((/** @type {any} */ s) => s.id === id);
  if (!row) throw new CliError(`No active chat with id ${id}. Check filament chats archived.`);
  const outsideId = page.outsideProject;
  const project = outsideId && row.project === outsideId ? "No Project" : row.projectName || row.cwd || "";
  return { row, outsideId, project };
}

/** @param {any} client @param {string} id */
const chatActivity = async (client, id) => (await client.get(`/sessions/${encodeURIComponent(id)}/live-state`)).live;

/** @param {string} id @param {string} from @param {string} action */
function moveReview(id, from, action) {
  if (!/^[\w-]{1,64}$/.test(from) || !/^(outside|(?:undo|to)-[\w-]{1,64})$/.test(action))
    throw new CliError("Open the chat’s move menu in the desktop app.", EXIT.needsPerson);
  return `[Review ${action.startsWith("undo-") ? "Undo" : "move"}](move:${id}/${from}/${action})`;
}

/** @param {Run} r @param {any} client @param {string} id @param {{ undo?: string | boolean, outside?: boolean, to?: string }} target */
async function desktopMove(r, client, id, target) {
  const live = await chatActivity(client, id);
  if (live?.projectMove || live?.window === "move") throw new CliError("There is a move in progress. Check the chat again when it finishes.", EXIT.busy);
  const { row, outsideId } = await chatRow(client, id);
  const to = (/** @type {string} */ project) => project === outsideId ? "outside" : `to-${project}`;
  if (target.undo && (live || !row.projectMove || (target.undo !== true && target.undo !== row.projectMove))) {
    const previous = row.previousProject;
    if (target.undo !== true || !previous || !/^[\w-]{1,64}$/.test(previous))
      throw new CliError("Undo is no longer available. Check the chat before previewing a new move.", EXIT.busy);
    const moveBack = `filament chats move ${id} ${previous === outsideId ? "--outside" : "--project " + previous}`;
    const reason = row.projectMove ? "Undo expires when this turn finishes." : "Undo has expired.";
    const reviewMoveBack = live ? undefined : moveReview(id, row.project, to(previous));
    if (!json(r, { id, applied: false, reason, moveBack, reviewMoveBack }))
      r.out(`${reason} Preview a new move back ${live ? "after the turn finishes" : "for approval"}.\n${reviewMoveBack || moveBack}`);
    return EXIT.busy;
  }
  if (target.to === row.project || (target.outside && row.project === outsideId))
    throw new CliError("This chat is already in that project.", EXIT.busy);
  const action = target.undo ? `undo-${row.projectMove}` : target.to ? to(target.to) : "outside";
  const review = moveReview(id, row.project, action);
  if (!json(r, { id, applied: false, needsPerson: true, review }))
    r.out(`No change yet. Send this link in the chat for review in the desktop app.\n${review}`);
  return EXIT.needsPerson;
}

/** @param {Run} r @param {any} client @param {string} id */
async function moveChat(r, client, id) {
  const { flags } = r;
  const given = flagValue(flags, "project").trim();
  const confirm = flagValue(flags, "confirm").trim();
  const undo = flags.undo === true;
  const outside = flags.outside === true;
  // Its new lead's thread in the same step (sessions/project-move.js `lead`).
  const lead = flagValue(flags, "lead").trim();
  if (r.words.length !== 2 || [flags.project, flags.outside, flags.undo].filter((v) => v !== undefined).length !== 1
      || (!given && !undo && !outside) || (flags.confirm !== undefined && !confirm) || (flags.lead !== undefined && (!lead || !given)))
    throw new CliError(`usage: filament ${MOVE_USAGE}`, EXIT.usage);
  const target = undo ? { undo: confirm || true } : outside ? { outside: true } : { to: (await projectOf(client, given)).id, ...(lead ? { lead } : {}) };
  const body = !confirm ? { ...target, preview: true } : undo ? target : { ...target, version: confirm };
  let plan;
  try {
    plan = await client.post(`/memory/sessions/${encodeURIComponent(id)}/move`, body);
  } catch (/** @type {any} */ e) {
    if (client.remote || e.status !== 403 || e.body?.press !== true) throw e;
    return desktopMove(r, client, id, target);
  }
  if (json(r, plan)) return;
  if (confirm) {
    r.out(`Chat ${id} moved to ${plan.name} (${plan.cwd}).${plan.relinked ? ` It is a thread of ${plan.relinked.lead} now, and its agent is told with its next message.` : ""}`);
    r.out(`${plan.items === 1 ? "1 memory moved" : plan.items + " memories moved"}. Files stayed in their original folder.`);
    if (plan.undo) r.out(`Preview Undo with filament chats move ${id} --undo`);
    return;
  }
  r.out(`Chat ${id} · ${plan.fromName} → ${plan.name}\nCurrent folder  ${plan.fromCwd}\nNext folder     ${plan.cwd}`);
  if (plan.lead) r.out(`Becomes a thread of ${plan.lead.title || "untitled"} (${plan.lead.id})${plan.leaves ? `, no more of ${plan.leaves}` : ""}. No Undo: a thread moves with its lead.`);
  if (plan.resolvedCwd !== plan.cwd) r.out(`Resolves to     ${plan.resolvedCwd}`);
  if (plan.make) r.out("Filament will set up the No Project folder.");
  r.out("Files stay where they are. The destination’s instructions and permissions apply. Approvals do not move or return with Undo.");
  r.out("Memory learns from earlier turns in their original project.");
  if (plan.permissions) r.out(`Permission mode  ${plan.fromPermissions} → ${plan.permissions}`);
  if (plan.originalReset?.length) r.out(`Settings affected by the original move  ${plan.originalReset.join(", ")}. Undo cannot restore cleared settings.`);
  if (plan.reset.length) r.out(`Settings that change  ${plan.reset.join(", ")}`);
  r.out(plan.memories.length ? `Memories that move (${plan.memories.length})` : "No memories move.");
  for (const m of plan.memories) r.out(`  ${m.id} · ${m.kind} · ${m.text}`);
  r.out(`Repeat with --confirm ${undo ? plan.undo : plan.version}`);
}

/** What an ask in a turn's run events asks, in a few words. @param {any} ev  its `ask` or `subagent-ask` event */
const askedOf = (ev) => String(ev?.form?.title || ev?.form?.questions?.[0]?.prompt || ev?.question || "a question");
/**
 * How long a chat's reply may say nothing — no words, no ping — before `filament chat` ends, saying the turn may go on:
 * Filament pings every 15 s of silence, so three pings missed (as app/agent/remote-agents.js `STREAM_IDLE_MS`).
 */
export const QUIET_MS = 45_000;

/** Words typed at a terminal, asked again until there are some. @param {import("./ask.js").Term} term @param {string} question */
async function wordsAt(term, question) {
  for (;;) {
    const a = await askLine(term, question);
    if (a) return a;
  }
}

/**
 * An ask a chat waits on (GET /api/sessions/:id/asks), put to the person at a terminal: what asks and what, its answers
 * numbered (`askChoice`), words where they answer it. → the answer the asks route takes: a choice by its option's id,
 * or the words typed — none of them read for a yes. One a terminal cannot answer (a form of several questions) is left
 * to the harness: exit 4.
 * @param {import("./ask.js").Term} term @param {any} ask
 * @returns {Promise<{ choice: string } | { words: string }>}
 */
async function answerAt(term, ask) {
  const who = ask.from === "chat" ? "The agent" : ask.from === "coding-agent" ? "The coding agent" : `Sub-agent ${ask.from}`;
  const command = ask.command && !String(ask.question).includes(ask.command) ? `\n  ${ask.command}` : "";
  const head = `${who} asks (ask ${ask.id}): ${ask.question}${command}`;
  // A secret's card (t-secret-card) is kept, or put off, on its card alone: what is typed at a terminal stays in its scroll.
  if (ask.form?.kind === "secret") throw new CliError(`${who} asks (ask ${ask.id}) for ${ask.form.secret?.label || "a secret"} — keep it, or press Not now, in the harness (filament open), where its card waits`, EXIT.needsPerson);
  /** @type {{ id: string, label: string, description?: string }[]} */
  const options = ask.options || [];
  if (!options.length) {
    if (!ask.words) throw new CliError(`${head} — answer it in the harness (filament open), where its turn waits`, EXIT.needsPerson);
    term.output.write(`${head}\n`);
    return { words: await wordsAt(term, "Your answer:") };
  }
  // A permission is its press, Allow or Deny; a question's words may answer it instead of its choices.
  const inWords = ask.words && ask.kind !== "permission" ? ["Answer in words"] : [];
  const i = await askChoice(term, head, [...options.map((o) => `${o.label}${o.description ? ` — ${o.description}` : ""}`), ...inWords]);
  return i < options.length ? { choice: options[i].id } : { words: await wordsAt(term, "Your answer:") };
}

/**
 * A client of the Filament a command names — a connected machine's (`--machine`, `--url`, FILAMENT_MACHINE: remotes.js),
 * else the one this data folder runs — and the flow context its steps take. @param {Run} r
 */
async function ready(r) {
  const which = machineOf(r.flags);
  const client = which ? await connectRemote(r.dataDir, which, { signal: r.signal }) : await connect(r.dataDir, { signal: r.signal });
  return { client, ctx: { client, term: r.term, out: r.out, flags: r.flags, signal: r.signal } };
}

/**
 * A provider's key as the command line shows it: a masked one's first and last characters only to a person at a
 * terminal — an agent's shell, a script's pipe or a log gets "set" (the review of 9fc83b83a: the status an agent runs
 * unasked put eight characters of every key in its transcript).
 * @param {any} u  an upstream as GET /api/upstreams gives it @param {boolean} shown
 */
const keyOf = (u, shown) => (u.provider?.keyless ? "keyless" : u.key?.stored ? (shown && u.key.masked) || "set" : "none");

/** A config with its masked secrets taken out: no part of a key, a token or a login. @param {any} v @returns {any} */
const unmasked = (v) =>
  Array.isArray(v) ? v.map(unmasked) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !/Masked$/.test(k)).map(([k, x]) => [k, unmasked(x)])) : v;

/** A duration in a few words. @param {number} ms */
const ago = (ms) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** A time as the chat list says it: today's at its hour, else its day. @param {number} at */
const when = (at) => {
  const d = new Date(Number(at) || 0);
  return d.toDateString() === new Date().toDateString() ? d.toTimeString().slice(0, 5) : d.toLocaleDateString("en-CA");
};

/** Rows of words in columns. @param {string[][]} rows */
const table = (rows) => {
  const w = rows[0]?.map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? "").length))) || [];
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? String(c ?? "") : String(c ?? "").padEnd(w[i]))).join("  ").trimEnd()).join("\n");
};

/**
 * What `filament chats archive` says once the server archived a chat (app/thread-archive.js `archive`), in the words the
 * page says it in (ui/harness/lib/thread-archive.js): the chats archived, then each thread's own folder put away with its
 * branch kept, or kept and why; and, where threads under it stay as they are (Only this chat), how many and how to take
 * them too. A chat archived already (`already`) is said so, and its threads archived now with it.
 * @param {string} id @param {any} done  the route's answer: `{ archived, folders, already? }`
 * @param {number} stay  the threads under it not archived, as the plan read before named them
 */
const archivedSaid = (id, done, stay) => {
  const n = (Array.isArray(done?.archived) ? done.archived : []).filter((/** @type {any} */ x) => String(x) !== id).length;
  const lines = [
    done?.already
      ? `Chat ${id} was archived already${n ? `, and ${n === 1 ? "its thread is" : `${n} of its threads are`} archived now` : ""}: filament chats unarchive ${id} brings it back.`
      : n
        ? `Chat ${id} and its ${n === 1 ? "thread are" : `${n} threads are`} archived: filament chats archived lists them; filament chats unarchive ${id} brings them back.`
        : `Chat ${id} is archived: filament chats archived lists it; filament chats unarchive ${id} brings it back.`,
  ];
  for (const f of Array.isArray(done?.folders) ? done.folders : [])
    lines.push(`  ${f.away ? `${f.branch}'s folder is put away, its branch kept` : f.uncommitted ? `${f.branch} has uncommitted changes: its folder is kept` : `${f.branch}'s folder is kept: ${f.why}`}`);
  if (stay > 0) lines.push(`Its ${stay === 1 ? "thread stays" : `${stay} threads stay`} as ${stay === 1 ? "it is" : "they are"}: filament chats archive ${id} --threads takes ${stay === 1 ? "it" : "them"} too.`);
  return lines.join("\n");
};

/** A typed value: true, false, a number, JSON, else the words. @param {string} v */
export const valueOf = (v) => {
  if (v === "true" || v === "false") return v === "true";
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^[[{"]/.test(v)) {
    try {
      return JSON.parse(v);
    } catch {}
  }
  return v;
};

/** A word the command needs, or a usage error that says so. @param {string | undefined} w @param {string} usage */
const need = (w, usage) => {
  if (!w) throw new CliError(`usage: filament ${usage}`, EXIT.usage);
  return w;
};

/**
 * The version of an agent `filament agents` names: what runs, as its card reads it (one that changed under Filament's
 * install, Antigravity's, before its receipt's). None for one not here.
 * @param {any} e  an entry of `GET /coding-agents` (app/coding-agents.js `Entry`) @returns {string | null}
 */
export const agentVersion = (e) => (e.state === "missing" ? null : e.runs || e.changed?.runs || e.installed?.version || null);

/**
 * Where Filament's own updates of an agent stand, in a line, as `filament agents` says it (its card says the same in
 * the page's words, ui/harness/lib/coding-agents.js `updatesWords`, in the same order): what is under way or waits (its
 * move at this Filament's first start, which its chats wait for; a version checked now, for this Filament or readied
 * for the next; one waiting to be moved to; its Update asked for; its Update's version that didn't pass its check; its
 * newest release unread), then one readied for the next Filament. Null where none is.
 * @param {{ name: string, update: string | null, updates: any }} e  `updates`: app/agent-updates.js `UpdatesView`
 * @returns {string | null}
 */
export const updatesLine = ({ name, update, updates: u }) => {
  if (!u) return null;
  const b = u.beforeTurns;
  const now = b
    ? `${b.step === "installing" ? `installing ${b.version}` : b.step === "checking" ? `checking ${b.version}` : b.step === "moving" ? `moving to ${b.version}` : `getting ${b.version} ready`}, the version this Filament was tested with, before its chats go on`
    : u.checking
    ? u.checkingFor ? `checking ${u.checking}, which Filament ${u.checkingFor} was tested with, for when that Filament runs` : `checking ${u.checking} before it moves to it`
    : u.waiting
      ? `${u.waiting.version} passed Filament's check: it moves to it once ${u.waiting.asked ? "no turn runs on it" : "nobody has used it for an hour"}`
      : u.asked
        ? "looking for a newer version"
        : u.failed && u.failed.version === update
          ? `${u.failed.version} didn't pass Filament's check (${u.failed.why})${u.failed.again ? ": Filament tries it again later" : ""}`
          : u.unread
            ? `Filament couldn't look for a newer version (${u.unread})`
            : "";
  const ahead = u.ahead ? `${u.ahead.version}, which Filament ${u.ahead.for} was tested with, passed Filament's check: it moves to it as Filament ${u.ahead.for} starts, before its chats go on` : "";
  const said = [now, ahead].filter(Boolean);
  return said.length ? `${name}: ${said.join("; ")}.` : null;
};

/**
 * Where Filament stands, in lines — the status's and setup's last word. `shown`: a person at a terminal reads it, who
 * sees a masked key's ends (`keyOf`).
 * @param {import("./client.js").Client} client @param {{ shown?: boolean }} [o]
 */
export async function statusOf(client, { shown = false } = {}) {
  // A view-only device is refused what acts or holds keys (/start, /upstreams): none of them, for it.
  const device = client.state?.device || null;
  /** @param {string} path */
  const read = (path) => (device?.scope === "view" ? client.get(path).catch(() => null) : client.get(path));
  const [start, ups, agents, accounts, lan, tail] = await Promise.all([
    read("/start"),
    read("/upstreams"),
    client.get("/coding-agents").catch(() => null),
    client.get("/agent-accounts").catch(() => null),
    // Its ways in over https, a full device's to read: the network listener (its firewall not read) and the tailnet's share.
    client.get("/remote/lan?firewall=0").catch(() => null),
    client.get("/remote/tailscale").catch(() => null),
  ]);
  /** @type {any[]} */
  const keys = (ups?.upstreams || []).filter((/** @type {any} */ u) => !u.agent);
  /** @type {any[]} */
  const rows = accounts?.agents || [];
  /** @type {any[]} */
  const entries = (agents?.entries || []).filter((/** @type {any} */ e) => e.state !== "missing");
  return {
    version: client.version,
    url: client.url,
    uptimeMs: Number(client.state?.uptimeMs) || 0,
    harness: `${client.url}/ui/harness.html`,
    // Another machine's (remotes.js): its name, and the device this command line is there.
    machine: client.remote ? String(client.state?.machine?.name || client.remote.name) : null,
    as: device ? { name: String(device.name || ""), scope: String(device.scope || "") } : null,
    models: { answering: Number(start?.connected?.models) || 0, example: start?.connected?.example || null },
    keys: keys.map((u) => ({ id: u.id, name: u.name, enabled: u.enabled !== false, key: keyOf(u, shown) })),
    // Every account of each: the first one found was its Default, turned off (the owner's of 11-05).
    agents: entries.map((e) => ({ id: e.id, name: e.name, state: e.state, ...signedInOf(e, rows) })),
    // The model it works with where no chat is named, never the setting ("" is no model): none, with why.
    memory: { on: !!start?.memory?.enabled, installed: !!start?.memory?.installed, model: start?.memory?.learnsWith || null, chosen: !!start?.memory?.chosen, whyNone: start?.memory?.whyNone || null },
    firstRun: start?.connected?.ok === false,
    // Asked for, and as it stands: the port the network listener listens on, whether Tailscale serves it, or why not.
    network: lan ? { on: lan.on === true, listening: Number(lan.listening?.port) || null, error: lan.error || null } : null,
    tailnet: tail ? { on: tail.on === true, served: !!tail.listening, error: tail.error || tail.enable || null } : null,
    // What a view-only device does not read: the models, keys and memory lines say nothing then.
    unread: device?.scope === "view" && !start,
  };
}

/**
 * The harness (or the console) opened in the person's browser, paired by a one-time link as this computer's own
 * (`filament open`, and `filament setup` at its end): a browser here is let in by its pairing, never by its address.
 * Another machine's page asks the browser for a code. → whether a page was opened.
 * @param {any} client @param {{ out: (s: string) => void, flags: Record<string, string | true> }} r @param {boolean} [toConsole]
 */
export async function openHere(client, r, toConsole = false) {
  const url = toConsole ? `${client.url}/` : `${client.url}/ui/harness.html`;
  // This command line's device is no browser's: the page there asks this browser to pair (the hunt of p1-cli).
  if (client.remote) {
    r.out(url);
    r.out(`This browser is not paired with ${client.remote.name}: the page asks for a code — Settings › Remote access there makes one (or run \`filament pair\` on ${client.remote.name}).`);
    return openPage(url, r.flags);
  }
  // This computer's own: a code made for the browser that opens the link, claimed on loopback alone, so its page
  // names a pairing of its own (devices.js `here`).
  /** @type {any} */
  const p = await client.post("/remote/pair", { scope: "full", here: true }).catch((/** @type {any} */ e) => {
    // While the desktop app holds its key, its window pairs a browser (its tray's Open in browser).
    if (e?.body?.press) return null;
    throw e;
  });
  if (!p?.code) {
    r.out(url);
    r.out("The Filament app runs here, and pairs a browser with its tray's Open in browser: use that, or type a code from the app's Settings › Remote access on the page this opens.");
    return openPage(url, r.flags);
  }
  // Its page moves on to this Filament's own name under localhost, where the browser opens it (src/ui/pair.js
  // `pageMove`): the browser's cookie is that name's alone, never sent to another port of this computer's address.
  const label = pageLabelOf(p.pageHost);
  const link = `${client.url}/ui/pair.html#code=${encodeURIComponent(p.code)}${label ? `&name=${label}` : ""}${toConsole ? "&to=console" : ""}`;
  r.out(link);
  const mins = Math.max(1, Math.round((Number(p.expiresAt) - Date.now()) / 60_000));
  const opened = openPage(link, r.flags);
  if (!opened) r.out(`A one-time link, good for ${mins} min: the browser that opens it, on this computer or through an SSH tunnel to it, is paired as this computer's own. Over a tunnel, open it at the tunnel's own address and port.`);
  return opened;
}

/** The status in a person's words. @param {Awaited<ReturnType<typeof statusOf>>} s */
export function statusWords(s) {
  // This computer's browser opens it paired (`filament open`); another machine's page asks the browser for a code.
  const lines = [`Filament ${s.version} at ${s.url}${s.machine ? ` on ${s.machine}` : ""} — up ${ago(s.uptimeMs)}`, `  harness : ${s.machine ? s.harness : `filament open (${s.harness}, paired with this computer's browser)`}`];
  if (s.as) lines.push(`  as      : ${s.as.name} (${s.as.scope === "view" ? "view-only: it reads" : "full: it drives"})`);
  if (s.unread) {
    lines.push("  (a view-only device: the models, the keys and memory are not read)");
    return lines.join("\n");
  }
  lines.push(`  models  : ${s.models.answering ? `${s.models.answering} can answer${s.models.example ? ` (${s.models.example}, say)` : ""}` : "none can answer yet — add a key (filament keys add) or connect a coding agent (filament agents)"}`);
  lines.push(`  keys    : ${s.keys.length ? s.keys.map((k) => `${k.id} (${k.key}${k.enabled ? "" : ", off"})`).join(", ") : "none"}`);
  lines.push(`  agents  : ${s.agents.length ? s.agents.map((a) => `${a.name} — ${a.state === "connected" ? [a.signedIn ? `signed in: ${a.signedIn}` : "connected, not signed in", ...a.apart].join(" · ") : a.state}`).join("; ") : "none found on this computer"}`);
  lines.push(`  memory  : ${!s.memory.on ? "off (filament memory on)" : !s.memory.installed ? "on, its engine not installed yet" : `on${s.memory.model ? (s.memory.chosen ? `, automatic learning through eligible providers (${s.memory.model} outside a chat)` : `, learning with ${s.memory.model}`) : s.memory.whyNone ? `, learning with no model (${s.memory.whyNone})` : ""}`}`);
  if (s.firstRun) lines.push("", "No model can answer yet: `filament setup` walks you through it.");
  return lines.join("\n");
}

/**
 * What `filament pair` says of a pairing's links (`POST /remote/pair`): each, and how to connect there; and where a link
 * of the network's carries its certificate's fingerprint (`fp=`), the fingerprint the browser's one warning shows. A
 * tailnet link's certificate a public authority signs: no warning is said of it, nor a fingerprint it has none of.
 * @param {{ links?: string[], fingerprint?: string | null }} p @returns {string[]}
 */
export function pairLinkWords(p) {
  const links = Array.isArray(p.links) ? p.links : [];
  if (!links.length) return [];
  const network = links.filter((l) => /[#&]fp=/.test(l));
  const lines = ["On the other machine, open:", ...links.map((l) => `  ${l}`), `or run there: filament connect ${links[0]}`];
  if (p.fingerprint && network.length) lines.push(`${network.length < links.length ? "On a link of the network, its" : "Its"} browser warns of the certificate once: the fingerprint it shows must be ${p.fingerprint}.`);
  return lines;
}

/** @type {Command[]} */
export const COMMANDS = [
  {
    name: "tool-guide",
    usage: "tool-guide <tool> [type] [--engine loop|coding] [--json]",
    summary: "Read a local tool guide without starting a chat",
    more: "Choose agent, tasks, thread, browser or artifact. Only artifact takes a type (default page). The default engine is coding. Machine options require a paired machine.",
    async run(r) {
      const [name, type, ...rest] = r.words;
      const engine = r.flags.engine ?? "coding";
      if (rest.length || (type && name !== "artifact") || (engine !== "coding" && engine !== "loop"))
        throw new CliError("Use tool-guide <tool> [artifact type] [--engine loop|coding]", EXIT.usage);
      let text;
      if (name === "artifact") {
        const { ARTIFACT_GUIDE } = await import("../app/agent/artifacts.js");
        const key = type || "page";
        if (!Object.hasOwn(ARTIFACT_GUIDE, key)) throw new CliError(`Choose an artifact type from ${Object.keys(ARTIFACT_GUIDE).join(", ")}`, EXIT.usage);
        text = ARTIFACT_GUIDE[/** @type {keyof typeof ARTIFACT_GUIDE} */ (key)];
      } else {
        const { toolGuide } = await import("../app/agent/tool-guides.js");
        text = toolGuide(name, { coder: engine === "coding", machines: true });
        if (!text) throw new CliError("Choose agent, tasks, thread, browser or artifact", EXIT.usage);
      }
      if (!json(r, { tool: name, text })) r.out(text);
    },
  },
  {
    name: "setup",
    usage: "setup",
    summary: "Set up coding agents, optional API keys and Memory, then open Filament",
    more: "Use an existing subscription through a coding agent or add a provider key. The terminal guides you through each optional step and starts Filament if needed. Run filament models to see available models and filament set model.name <model> --defaults to choose one for new chats.",
    run: (r) => {
      if (machineOf(r.flags)) throw new CliError("setup runs on the machine Filament runs on: run it there (a connected machine's coding agents sign in on it)", EXIT.usage);
      return runSetup(r);
    },
  },
  {
    name: "status",
    usage: "status [--json]",
    summary: "Whether Filament runs, where, and what is set up: models, keys, coding agents, memory",
    async run(r) {
      let client;
      const which = machineOf(r.flags);
      try {
        client = which ? await connectRemote(r.dataDir, which) : await connect(r.dataDir);
      } catch (/** @type {any} */ e) {
        if (e instanceof CliError && e.code === EXIT.usage) throw e;
        if (json(r, { running: false, url: which ? remoteNamed(r.dataDir, which).url : whereFilament(r.dataDir).url, error: e.message })) return e instanceof CliError ? e.code : EXIT.noFilament;
        throw e;
      }
      const s = await statusOf(client, { shown: !!r.term.output.isTTY });
      if (!json(r, { running: true, ...s })) r.out(statusWords(s));
    },
  },
  {
    name: "open",
    usage: "open [console] [--no-open]",
    summary: "Open the harness in your browser, paired with this Filament by a one-time link (console: the Filament console)",
    more: "Here, the link is the pairing page's with a code made for it (good for five minutes and one claim, on this computer or through an SSH tunnel to it alone), its page moving on to this Filament's own name under localhost, so the browser's cookie is sent to no other port of this computer: the browser that opens it is paired as this computer's own, then opens it. --no-open says the link instead, for a browser at an SSH tunnel's other end (ssh -L): open it at the tunnel's own address and port. While the Filament app runs, its tray's Open in browser does this; here the page opens unpaired. With --machine, the page there asks the browser for a code.",
    async run(r) {
      const { client } = await ready(r);
      await openHere(client, r, r.words[0] === "console");
    },
  },
  {
    name: "keys",
    usage: "keys [list | add [provider] [--address <url>] | show <id> | set <id> <field> <value> | test <id> | remove <id>]",
    summary: "Your providers and their API keys: list them, add one (typed as stars), show or change one, try one, remove one",
    more: [
      "filament keys                 the providers with a key, each masked",
      "filament keys add [provider]  add a key: openai, anthropic, gemini, openrouter… (asked where not named, in Add a provider's order); --plan <id> where it has",
      "                              several, --prefix <name> for its models' prefix, --name <name> for what the model",
      "                              picker shows it as (two of one provider need names apart); the key is typed as stars, or",
      "                              piped in with --key-stdin — never given on the command line; --no-test adds it untried",
      "filament keys add openai-compatible --address <url>   any server that speaks OpenAI's API, at its address (asked where not",
      "                              given); anthropic-compatible for Anthropic's Messages API. Its key only where one is typed or",
      "                              piped in (a server on your network may ask none); its prefix is its host's word, or --prefix",
      "filament keys show <id>       its fields: address, key (set or not), prefix, billing, the models it hides, its routes",
      "filament keys set <id> <field> <value>   one field, as Settings › Providers sets it: name, enabled (on|off), baseUrl,",
      "                              type, billing (metered|plan|default), authStyle, wireApi, modelsPath, discoverModels,",
      "                              hiddenModels and models (a,b or none), prefix",
      "filament keys set <id> key    a new key, typed as stars or piped in with --key-stdin",
      "filament keys set <id> headers --json-stdin   headers from stdin, {\"Name\": \"value\"}, by name (null takes one out)",
      "                              an address moved while its key is kept is the person's press while the desktop app runs",
      "filament keys test <id>       ask the provider whether the key works",
      "filament keys remove <id>     remove it (--yes asks nothing; --also removes the routes that name it too)",
    ].join("\n"),
    async run(r) {
      const [sub = "list", arg] = r.words;
      const { client, ctx } = await ready(r);
      if (sub === "show" || sub === "set") {
        const done = sub === "show" ? await runKeyShow(client, r, arg) : await runKeySet(client, r, r.words.slice(1));
        if (!json(r, done.json)) r.out(done.lines.join("\n"));
        return;
      }
      if (sub === "list") {
        /** @type {any[]} */
        const ups = ((await client.get("/upstreams")).upstreams || []).filter((/** @type {any} */ u) => !u.agent);
        const shown = !!r.term.output.isTTY;
        if (json(r, ups.map((u) => ({ id: u.id, name: u.name, enabled: u.enabled !== false, key: keyOf(u, shown), keyless: !!u.provider?.keyless })))) return;
        r.out(ups.length ? table([["ID", "PROVIDER", "KEY", ""], ...ups.map((u) => [u.id, u.name, keyOf(u, shown), u.enabled === false ? "off" : ""])]) : "No provider has a key yet: filament keys add");
        return;
      }
      if (sub === "add") {
        // Added, and the provider said no: the key is there, and the command says it does not work (exit 1).
        return (await addKey(ctx, arg || "")).works === false ? EXIT.failed : EXIT.ok;
      }
      if (sub === "test") return (await tryKey(ctx, need(arg, "keys test <id>"))) ? EXIT.ok : EXIT.failed;
      if (sub === "remove") {
        const id = need(arg, "keys remove <id>");
        if (r.flags.yes !== true) {
          if (!r.term.tty) throw new CliError(`removing ${id} asks first: add --yes`, EXIT.needsPerson);
          if (!(await askYes(r.term, `Remove ${id} and its key?`, { fallback: false }))) return EXIT.ok;
        }
        /** @type {any} */
        const gone = await client.del(`/upstreams/${encodeURIComponent(id)}${r.flags.also === true ? "?also=1" : ""}`).catch((/** @type {any} */ e) => {
          if (e?.body?.routes) throw new CliError(`${e.message} — add --also to remove ${e.body.routes.map((/** @type {any} */ x) => x.match).join(", ")} with it`, EXIT.failed, e.body);
          throw e;
        });
        r.out(`Removed ${gone?.name || id}.`);
        return;
      }
      throw new CliError(`no keys command "${sub}" — filament help keys`, EXIT.usage);
    },
  },
  {
    name: "agents",
    usage: "agents [list | limits | order <id> | revoke-paid <connection> | preview <id> chat <chat> | preview <id> model <model> | detect | install <id> | connect <id> | off <id> | sign-in <id> | check <id> | sign-out <id> | account add|rename|on|off|remove|workers <id>]",
    summary: "Your coding agents (Claude Code, Codex…): find them, install, connect, sign in, and their accounts",
    more: [
      "filament agents               the coding agents on this computer: who each is signed in as, the version it runs",
      "                              and the one this Filament was tested with, and Filament's updates of it under way;",
      "                              MID-TURN, what of a change of a chat's model or effort its running turn follows at",
      "                              its next step, as it declared at its last start (else its next turn takes it)",
      "filament agents limits        every account on and its plan: its fullest window, spent and until when, signed",
      "                              out, not installed here; and how many can run a turn now (Library › Accounts & limits)",
      "                              Saved orders include billing and approval expiry. Edit in Library › Accounts & limits.",
      "filament agents revoke-paid <connection>   stop new automatic paid starts on this connection for all chats",
      "                              Use the exact connection ID from agents limits. Work already sent can still cost money.",
      "filament agents order <id>    inspect one coding agent’s order and the available connection IDs",
      "                              set <id1> <id2> …, paid block|review, denied stop|skip, return on|off or disable",
      "                              Preview first, then add --yes. All chats using this order are affected. Paid use",
      "                              still requires a separate decision. Pinned chats keep their account.",
      "filament agents preview <id> chat <chat>    preview the account order with this local chat’s model and tuning",
      "filament agents preview <id> model <model>  preview for a model, e.g. codex model codex/gpt-6-astra",
      "                              May refresh plan readings. Sends no prompt. The next turn checks again.",
      "                              Choose Automatic and optional continuation in the chat’s model picker. Picking",
      "                              a model manually clears both. Approve or revoke paid use in Accounts & limits.",
      "filament agents detect        look again for the ones installed",
      "filament agents install <id>  install one (claude-code, codex, grok-build, antigravity-acp…), in Filament's terminal",
      "filament agents connect <id>  let Filament run it; off <id> stops that",
      "filament agents sign-in <id>  sign it in: a page in your browser, or a line to run (--way <id> where it has",
      "                              several, --no-open to only print the page's address); check <id> reads it again",
      "                              A key's way takes a key typed as stars, piped in (--key-stdin), or the one Filament",
      "                              keeps for a provider of yours (--from <provider id>: GLM Agent takes zai's)",
      "filament agents sign-out <id> sign it out",
      "--account <name>              one of an agent's accounts (Default, or one you added in Settings › Coding agents)",
      "                              for sign-in, check and sign-out; check alone reads each that is on",
      "filament agents account add <id> <name>   another account beside the agent's Default (a folder of its own where the",
      "                              agent keeps its login in one; a name no other account has), then: agents sign-in <id> --account <name>",
      "filament agents account workers codex private|share|block --account Default   set up private workers or change sharing in personal Recents.",
      "                              Private is the default. Sign in once more to keep new workers on a separate profile.",
      "                              Sharing is optional. Existing workers stay on their original profiles.",
      "filament agents account rename <id> --account <name> <new name>; account on|off <id> --account <name> (off keeps",
      "                              its sign-in, and runs nothing on it); account remove <id> --account <name> (asks;",
      "                              --yes asks nothing). The Default keeps its name and stays: agents off <id> turns it off",
    ].join("\n"),
    async run(r) {
      const [sub = "list", arg] = r.words;
      const { client, ctx } = await ready(r);
      if (sub === "list") {
        const s = await statusOf(client, { shown: !!r.term.output.isTTY });
        /** @type {any[]} */
        const all = (await client.get("/coding-agents")).entries || [];
        const none = { accounts: [], signedIn: "", apart: [] };
        const rows = all.map((e) => {
          const { accounts, signedIn, apart } = s.agents.find((a) => a.id === e.id) || none;
          // Its version as it runs here, the one this Filament was tested with, and where Filament's own updates of it stand.
          // What of a change of a chat's model or effort its running turn follows, as it declared at its last start.
          return { id: e.id, name: e.name, state: e.state, signedIn, accounts, install: e.state === "missing" ? e.install?.line || "" : "", version: agentVersion(e), tested: e.tested || null, update: e.update || null, updates: e.updates || null, inTurn: e.inTurn || [], apart };
        });
        if (json(r, rows.map(({ apart, ...x }) => x))) return;
        // The ones not installed, of the many Filament knows, in a line after the ones here.
        const here = rows.filter((x) => x.state !== "missing");
        const missing = rows.filter((x) => x.state === "missing").map((x) => x.id);
        /** The SIGNED IN column: who, the accounts off or signed out after. @param {typeof rows[number]} x */
        const who = (x) => [x.signedIn || `no — filament agents sign-in ${x.id}`, ...x.apart].join(" · ");
        /** The VERSION column: what runs, and the version this Filament was tested with where that is another. @param {typeof rows[number]} x */
        const ver = (x) => [x.version || "", x.tested && x.tested !== x.version ? `(tested: ${x.tested})` : ""].filter(Boolean).join(" ");
        /** The MID-TURN column: what of a change of a chat's model or effort its running turn follows. @param {typeof rows[number]} x */
        const mid = (x) => (x.inTurn.length ? x.inTurn.join(", ") : "next turn");
        if (here.length) r.out(table([["ID", "AGENT", "STATE", "VERSION", "MID-TURN", "SIGNED IN"], ...here.map((x) => [x.id, x.name, x.state, ver(x), mid(x), x.state === "connected" ? who(x) : x.state === "ready" ? `(filament agents connect ${x.id})` : ""])]));
        else r.out("No coding agent is installed on this computer.");
        // Filament's own updates of each, where one is under way or waits.
        const news = here.map(updatesLine).filter(Boolean);
        if (news.length) r.out(`\n${news.join("\n")}`);
        // An agent with more than one account: each, by the name --account takes.
        for (const x of here.filter((y) => y.state === "connected" && y.accounts.length > 1))
          r.out(`\n${x.name}'s accounts — --account <name> picks one for sign-in, check and sign-out:\n${table(x.accounts.map((a) => [`  ${a.label}`, a.off ? "off — Filament does not use it" : a.signedIn || "not signed in"]))}`);
        for (const x of here) {
          const workers = x.accounts.filter((a) => a.workerHistory);
          if (workers.length) r.out(`${x.name} worker history · ${workers.map((a) => `${a.label} (${a.workerHistory}${a.workerFor ? " for " + a.workerFor : ""})`).join(", ")}`);
        }
        if (missing.length) r.out(`\nNot installed here: ${missing.join(", ")} — filament agents install <id>.`);
        return;
      }
      if (sub === "order") return accountOrder(ctx, r.words.slice(1));
      if (sub === "revoke-paid") {
        if (r.words.length !== 2 || !arg || r.flags.account != null)
          throw new CliError("filament agents revoke-paid <connection>", EXIT.usage);
        /** @type {{ agents: any[] }} */
        const { agents } = await client.get("/agent-accounts");
        if (!agents.some((row) => row.upstream === arg && row.priority?.payment))
          throw new CliError("Use the exact connection ID from filament agents limits.", EXIT.usage);
        const { payment } = await client.del(`/agent-accounts/${encodeURIComponent(arg)}/payment`);
        if (payment?.until !== null) throw new CliError("Could not verify revocation. Check filament agents limits.");
        if (json(r, { upstream: arg, until: null, busy: !!payment.busy })) return;
        r.out(`${arg} · Automatic paid use is off. ${payment.busy ? "A paid turn is still active. " : ""}Work already sent may still cost money.`);
        return;
      }
      if (sub === "preview") {
        const [, agent, kind, value] = r.words;
        if (r.words.length !== 4 || !agent || !value || !["chat", "model"].includes(kind))
          throw new CliError("filament agents preview <id> chat <chat> or filament agents preview <id> model <model>", EXIT.usage);
        /** @type {any} */
        const p = await client.post(`/account-priorities/${encodeURIComponent(agent)}/preview`, kind === "chat" ? { session: value } : { model: value });
        if (json(r, p)) return;
        const mode = kind === "model" ? "Preview" : p.active ? "Automatic" : "Manual";
        r.out(`${mode} · ${p.model} · ${p.chosen ? "Automatic would use " + p.chosen.upstream : p.error || "No eligible account"}`);
        if (p.current) r.out(`Current account · ${p.current}`);
        if (p.pinned && p.pinned !== p.current) r.out(`Pinned for the next manual turn · ${p.pinned}`);
        if (p.backup) r.out(`Next eligible backup now · ${p.backup}`);
        for (const row of p.rows || []) r.out([row.upstream, row.billing, row.reason || "eligible", row.stop && "Stops here"].filter(Boolean).join(" · "));
        return;
      }
      if (sub === "limits") {
        const l = limitsOf((await client.get("/agent-accounts")).agents || []);
        if (json(r, l)) return;
        for (const p of l.priorities || []) {
          r.out(`${p.agent} · ${p.order.join(" → ")} · ${p.askHandoff ? "ask before handoff" : "automatic handoff when safe"}`);
          if (p.paidBlocked) r.out("Automatic paid use is blocked for this order.");
          for (const a of p.accounts) {
            const paid = a.until ? "approved until " + new Date(a.until).toISOString() : a.billing && a.billing !== "plan" ? "no payment approval" : "";
            r.out([a.upstream, a.off ? "off" : "", a.billing || "billing unverified", paid, a.busy ? "paid turn in progress" : ""].filter(Boolean).join(" · "));
          }
        }
        if (!l.accounts.length) return void r.out("No coding agent account is on: filament agents lists the agents, and agents connect <id> lets Filament run one.");
        const now = { ready: "can run", near: "can run, near its limit", spent: "spent", out: "signed out", gone: "not installed here", unknown: "" };
        r.out(table([["ACCOUNT", "NOW", "PLAN"], ...l.accounts.map((x) => [x.name, now[x.state], x.words])]));
        if (l.on) r.out(`\n${l.ready} of ${l.on} account${l.on === 1 ? "" : "s"} can run a turn now.`);
        return;
      }
      if (sub === "detect") {
        /** @type {any} */
        const d = await client.post("/acp/detect", {});
        if (json(r, d)) return;
        const found = (d.agents || []).filter((/** @type {any} */ a) => a.installed).map((/** @type {any} */ a) => a.id);
        r.out(found.length ? `Installed: ${found.join(", ")}${d.added?.length ? ` — added ${d.added.join(", ")}` : ""}.` : "No coding agent is installed on this computer: filament agents install <id>.");
        return;
      }
      if (sub === "account") {
        r.out((await runAccount(client, { words: r.words.slice(1), flags: r.flags, term: r.term })).join("\n"));
        return;
      }
      const id = need(arg, `agents ${sub} <id>`);
      if (sub === "sign-in") return (await signIn(ctx, id)) ? EXIT.ok : EXIT.failed;
      if (sub === "sign-out") {
        const row = await accountOf(client, id, { account: accountFlag(r.flags), term: r.term });
        await client.post(`/agent-accounts/${encodeURIComponent(row.upstream)}/sign-out`, {});
        r.out(`${row.name} is signed out.`);
        return;
      }
      if (sub === "check") {
        // Each account of the agent, or the one --account names: signed in where one on is. One off is said so, never
        // read — the person turned it off, and the server has no such agent on to ask.
        const { name, rows, several } = await accountsNamed(client, id, accountFlag(r.flags));
        let on = 0;
        let any = false;
        for (const row of rows) {
          const called = several ? `${name} · ${accountLabel(row)}` : String(row.name);
          if (row.off === true) {
            r.out(`${called} is off: Filament does not use it (Settings › Coding agents turns it on).`);
            continue;
          }
          on++;
          /** @type {any} */
          const a = await client.post(`/agent-accounts/${encodeURIComponent(row.upstream)}/check`, {});
          const who = signedInWords(a.agent);
          any ||= !!who;
          r.out(who ? `${called} is signed in: ${who}.` : `${called} is not signed in: filament agents sign-in ${id}${several ? ` --account ${accountWord(row)}` : ""}.`);
        }
        // Only accounts off: nothing to sign in, as the person chose.
        return any || !on ? EXIT.ok : EXIT.needsPerson;
      }
      if (sub === "install" || sub === "connect" || sub === "off") {
        /** @type {any[]} */
        const entries = (await client.get("/coding-agents")).entries || [];
        const e = entries.find((x) => named(id, x.id, x.name));
        if (!e) throw new CliError(`no coding agent "${id}" — ${entries.map((x) => x.id).join(", ")}`, EXIT.usage);
        /** @type {any} */
        const done = await client.post(`/coding-agents/${encodeURIComponent(e.id)}/${sub}`, {}, { timeoutMs: 300_000 });
        if (sub === "install")
          r.out(
            done.updating
              ? `Filament checks ${e.name} ${done.updating} on its own first, and moves it there once no turn runs on it: Settings › Coding agents says how it goes.`
              : done.installing
                ? `Installing ${e.name} in Filament's terminal: ${done.installing.line}\nThen: filament agents connect ${e.id}`
                : `Run this to install ${e.name}, then filament agents connect ${e.id}:\n  ${done.line}`,
          );
        else r.out(sub === "connect" ? `${e.name} is connected: filament agents sign-in ${e.id} signs it in.` : `${e.name} is off: Filament runs it no more.`);
        return;
      }
      throw new CliError(`no agents command "${sub}" — filament help agents`, EXIT.usage);
    },
  },
  {
    name: "models",
    usage: "models [--json]",
    summary: "The models a chat can run on: each name as the message box takes it",
    async run(r) {
      const { client } = await ready(r);
      /** @type {any} */
      const m = await client.get("/models");
      // Those a chat can run on, as the server counts them (its `answers`, readiness.js) — an older Filament's, which
      // says none, all but the effort twins.
      /** @type {any[]} */
      const all = m.models || [];
      const said = all.some((/** @type {any} */ x) => "answers" in x);
      const list = all.filter((/** @type {any} */ x) => (said ? x.answers === true : x.source !== "effort-variant"));
      if (json(r, list.map((x) => ({ id: x.id, upstream: x.upstream, label: x.label || null, codingAgent: !!x.codingAgent })))) return;
      r.out(list.length ? table([["MODEL", "FROM"], ...list.map((x) => [x.id, x.upstream])]) : "No model can answer yet: filament keys add, or filament agents.");
    },
  },
  {
    name: "routes",
    usage: ROUTES_USAGE,
    summary: "Where each model goes first and its backups in order, and a model's backups set, as Settings › Providers does",
    more: [
      "filament routes                  failover on or off, the models with backups, and the routes set in the console",
      "filament routes show <model>     where it goes first, its backups, the route that takes it",
      "filament routes backups <model> <provider>=<model there> …   its backups in order (--none: none)",
      "a backup is a provider's API: a coding agent is none. Failover: filament settings set rules.resilience.failover true.",
      "The routes set in the console stay the console's; a provider's prefix moves with filament keys set <id> prefix <name>.",
    ].join("\n"),
    async run(r) {
      const { client } = await ready(r);
      const done = await runRoutes(client, r);
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "space",
    usage: SPACE_USAGE,
    summary: "A Space's issues, settings, routines and the models its agents run on",
    more: [
      "filament space settings                   Settings › Space: every Space's model, effort and asks, and the Spaces with their own",
      "filament space settings --project <p>     one Space's own, and what its agents run on now",
      "filament space issues --project <p>       pulled issues, last service status and board column, with local moves marked",
      "filament space set model <name>           every Space's (with --project, that Space's own); effort low…max; asks ask, run or chat",
      "                                          (--unset, or \"\", takes one away)",
      "filament space routines --project <p>     its routines and watchers: id, state, when, the model each runs on",
      "filament space routine <id> --project <p> one; routine <id> model <name> [--effort <level>] picks its model (--unset: the Space's)",
      "A model that names a coding agent's mode, and asks run (an app's ask runs at once), are the person's press while the",
      "desktop app runs. A routine is proposed by an agent (the space tool) and switched on by the person on its card.",
    ].join("\n"),
    async run(r) {
      const { client } = await ready(r);
      const done = await runSpace(client, r);
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "memory",
    usage: "memory [on | off | models | model <name | auto | off> [--yes]]",
    summary: "Manage Memory and choose how it learns from your chats",
    more: "filament memory models lists available destinations. Choose one with filament memory model <name>. Review coding agent quota and backup destinations before approving with --yes. Automatic learning (model auto) uses eligible providers. model off pauses learning and keeps chat history and recall. memory off disables recall too.",
    async run(r) {
      const [sub = "show", arg] = r.words;
      const { client } = await ready(r);
      if (sub === "on" || sub === "off") {
        await client.post("/memory/enabled", { enabled: sub === "on" });
        r.out(`Memory is ${sub}.`);
        return;
      }
      if (sub === "models") {
        const choices = await learningModels(client);
        if (!json(r, choices)) r.out(choices.map(modelWords).join("\n") || "No eligible models. Connect a provider or supported coding agent.");
        return;
      }
      if (sub === "model") {
        if (r.words.length > 2) throw new CliError("usage: filament memory model <name | auto | off>", EXIT.usage);
        const name = need(arg?.trim(), "memory model <name | auto | off>");
        const ms = await setLearningModel({ ...r, client }, name);
        if (!ms) return EXIT.needsPerson;
        if (!json(r, ms)) r.out(learningWords(ms));
        return;
      }
      if (sub !== "show") throw new CliError(`no memory command "${sub}" — filament help memory`, EXIT.usage);
      /** @type {any} */
      const st = await client.get("/memory/status");
      /** @type {any} */
      const models = (await client.get("/memory/models")).models || {};
      if (json(r, { enabled: !!st.enabled, engine: st.engine?.state || null, learnsWith: st.enabled && models.now || null, from: models.from || null, summarizer: models.summarizer || null, whyNone: models.whyNone || null })) return;
      r.out(st.enabled ? `Memory is on${st.engine?.state ? ` (its engine: ${st.engine.state})` : ""}. ${learningWords(models)}` : learningWords({ ...models, enabled: false }));
      if (st.enabled) r.out("The native loop keeps its briefing across compaction when standing memory is unchanged. Git status accompanies the first message at the start and after compaction.");
      if (st.enabled) r.out("Other open chats in scope receive new rules and claims, about 300 tokens per turn beside recall. Your rules come first. A renewed briefing starts a new change list. Supported in the native loop, Codex, Claude Code, Antigravity and Copilot.");
    },
  },
  {
    name: "chats",
    usage: "chats [archived] | chats search <words> | chats show <id> | chats recovery <id> | chats changes <id> [turn] | chats tools <id> [turn] | chats cache <id> | chats context <id> [retry] | chats projects | chats stop|reset|archive|unarchive|detach|pin|unpin <id> | chats attach <id> --to <lead> | chats rename <id> <title> | chats move <id> … | chats workers <id> …",
    summary: "Find chats and projects, inspect a chat, move it or undo a move, stop, archive, pin, rename, detach or attach it",
    more: [
      "filament chats                     the newest 20, pinned ones and threads marked; chats archived lists the archived ones",
      "filament chats search <words>      search chat names and messages. Keep double quotes around an exact phrase.",
      "filament chats show <id>           check an active chat’s project, folder and move receipt",
      "filament chats changes <id> [turn]   list a turn’s saved changes and files with uncertain authorship",
      "filament chats tools <id> [turn]   inspect saved tool outcomes in a turn (latest by default), without inputs or output",
      "filament chats cache <id>          inspect the latest turn’s cache counts, rewrites and reasoning refusals",
      "filament chats context <id> [retry]  show the count after compaction, the turns the active window holds after an agent's own compaction, writer, calls and price, or let the same model try again at the next compaction",
      "  In Codex a blank message or “Continue.” can wake the agent for a report. Request details explain any fallback to the user role.",
      "filament chats recovery <id>       check the latest interruption or continuation and its original agent",
      "filament chats projects            list registered projects by id, name and folder",
      "filament chats stop <id> [--force] stops the turn that runs there, as its Stop does (--force: Force stop)",
      "filament chats reset <id>          a coding agent's next turn starts a fresh session from Filament's copy, as /reset and the Context popover's Reset do: whole where it is small, else from a summary or the instant fold",
      "filament chats archive <id>        hides it from the list, as Archive does: a thread's own folder put away, its branch kept",
      "  --threads                        every thread under it archived with it, as Archive all does; without it they stay",
      "filament chats unarchive <id>      brings it back, and the threads archived with it",
      "filament chats detach <id>         a thread made a chat of its own, as Detach from its lead does: its folder and branch stay",
      "filament chats attach <id> --to <lead>  a chat made a thread of another, as dropping it on that chat in the left bar does;",
      "                                   one of another project moves there with it: chats move <id> --project <p> --lead <lead>",
      "filament chats pin <id>            keeps it at the top of its project; unpin lets it go",
      "filament chats rename <id> <title> its name in the list; filament set display.title --unset --chat <id> clears it",
      `filament ${WORKER_USAGE}`,
      "  List pending and recent Codex decisions. Choose an exact model to preview one worker. --json returns target.version.",
      "  Only start or cancel on request. Exit 4 asks the person to review the worker in chat. Sharing stays unchanged.",
      `filament ${MOVE_USAGE}`,
      "  When the desktop app needs your approval, exit 4 returns a review link. Send it in a Filament reply to open the preview.",
      "  After a new turn, Undo expires. Exit 5 may offer a fresh move back (reviewMoveBack in JSON). It requires separate approval.",
      "  Preview the move or undo, then repeat with the confirmation shown. Files stay in place. --json gives version for a move and undo for Undo.",
      "A thread's title reads (thread of <its lead's id>), a lead's ends · 3 threads; --json gives threadOf and threads.",
      "Deleting a chat stays the harness's (its ⋯ › Delete…): it cannot be undone.",
    ].join("\n"),
    async run(r) {
      const { client } = await ready(r);
      const [sub = "", id, ...rest] = r.words;
      if (sub === "context") {
        const usage = "chats context <id> [retry]";
        if (rest.length && (rest.length !== 1 || rest[0] !== "retry")) throw new CliError(usage, EXIT.usage);
        await chatRow(client, need(id, usage));
        const at = `/sessions/${encodeURIComponent(id)}`;
        if (rest[0] === "retry") {
          const done = await client.post(at + "/compact/reset-writer", {});
          if (!json(r, done)) r.out("The same model can write summaries again.");
          return;
        }
        const { compaction: plan, current } = await client.get(at + "/compose?dry=1&compaction=1");
        const after = current?.compactedSince ? {
          tokens: (current.agentHeld ? current.agentHeld.held : current.whole) || null,
          estimated: current.agentHeld === null,
        } : null;
        // A coding agent compacted its own context and handed no summary over: the copy starts there all the same.
        const head = current?.head?.pointer ? current.head : null;
        if (json(r, { id, compaction: plan || null, ...(after ? { after } : {}), ...(head ? { head } : {}), ...(current?.range ? { range: current.range } : {}) })) return;
        if (after) r.out(after.tokens
          ? `After compaction, ${after.estimated ? "about " : ""}${after.tokens.toLocaleString("en-US")} tokens.`
          : "After compaction, the coding agent did not report a count.");
        // What it left out of the copy (`pointed`): its turns, and the work of the turn its cut fell in up to a known cut.
        const p = head?.pointed;
        const gone = p ? [p.to >= p.from ? (p.from === p.to ? `turn ${p.from}` : `turns ${p.from}–${p.to}`) : "", p.during ? `the work of turn ${p.during} up to its cut` : ""].filter(Boolean).join(" and ") : "";
        const many = !!p && (p.to > p.from || (p.to >= p.from && !!p.during));
        if (head) r.out(`Filament's copy starts ${head.during != null ? `in turn ${head.during}` : `after turn ${head.toTurn}`}: ${head.by || "the agent"} compacted its own context and handed no summary over; ${gone ? `${gone} ${many ? "are" : "is"} not in the copy` : "the copy holds that turn whole"}.`);
        // The active window where the copy starts at a coding agent's own compaction (the lead's X12 D4).
        if (current?.range) r.out(`The active window holds ${current.range}.`);
        if (!plan) return void r.out("The coding agent manages this chat's context.");
        const w = plan.writers;
        const summary = plan.methods?.summary;
        const price = summary?.cost;
        if (w?.refused) r.out(`${[w.refused.model, ...(w.refused.others || [])].join(", ")} declined a summary in this chat. Reset with filament chats context ${id} retry`);
        // The figure the instant line is held against: what a fold leaves of the turns it folds, the summary before them aside.
        const fold = plan.methods?.fold;
        if (fold?.possible && Number(plan.instantTokens) > 0)
          r.out(`A fold leaves ${Number(fold.earlier).toLocaleString("en-US")} tokens of the turns it folds, ${fold.instant ? "within" : "over"} the ${Number(plan.instantTokens).toLocaleString("en-US")}-token instant line.`);
        if (summary?.reads === "instant") return void r.out("Instant fold. No model call.");
        if (!w?.chosen) return void r.out("Local fold when possible.");
        r.out(`Next summary by ${w.chosen.model}${price != null ? ` (about $${price.toFixed(4)})` : ""}`);
        if (summary?.reads === "fork") r.out("Reads the warm cache in one call.");
        if (summary?.reads === "whole") r.out("Reads the turns whole in one call.");
        if (summary?.reads === "folded") r.out("Reads the folded turns in one call.");
        if (summary?.reads === "slices") {
          const limit = summary.sliceBudget ? `, up to ${summary.sliceBudget.toLocaleString("en-US")} tokens per slice` : "";
          r.out(`Reads the folded turns in about ${summary.slices} ${summary.slices === 1 ? "call" : "calls"}${limit}.`);
        }
        return;
      }
      if (sub === "workers") return chatWorkers(r, client, need(id, WORKER_USAGE));
      if (sub === "cache") {
        const usage = "chats cache <id>";
        if (rest.length) throw new CliError(usage, EXIT.usage);
        await chatRow(client, need(id, usage));
        const startedBusy = !!(await chatActivity(client, id));
        const result = await savedCache(client, id);
        const busy = startedBusy || !!(await chatActivity(client, id));
        if (json(r, { id, busy, ...result })) return;
        if (busy) r.out("This chat was busy during the check. Saved results may be incomplete.");
        if (result.partial) r.out("Part of this turn’s run history is unavailable.");
        if (result.turn != null) r.out("Turn " + result.turn);
        if (!result.events.some(e => e.type === "round-cache")) r.out("No per-request cache counts reported for this turn.");
        for (const event of result.events) r.out(cacheLine(event));
        return;
      }
      if (sub === "changes") {
        await chatRow(client, need(id, "chats changes <id> [turn]"));
        const startedBusy = !!(await chatActivity(client, id));
        const turn = await savedTurn(client, id, rest, "changes");
        const got = turn == null ? {} : await client.get(`/memory/sessions/${encodeURIComponent(id)}/changes?turn=${turn}`);
        const { files = [], during = [], outside = [], errors = [], note = null, folder = null } = got;
        const busy = startedBusy || !!(await chatActivity(client, id));
        if (json(r, { id, turn, busy, folder, files, during, outside, errors, note })) return;
        if (busy) r.out("This chat was busy during the check. Saved results may be incomplete.");
        if (turn == null) return r.out("This chat has no turns.");
        r.out(`Turn ${turn} · ${files.length} file${files.length === 1 ? "" : "s"} changed`);
        const pathOf = (f) => JSON.stringify(f.place && f.place !== folder ? f.place + "/" + f.path : f.path);
        for (const f of files) r.out(`${f.status}  ${pathOf(f)}${f.via === "command" ? " · inferred from a command" : ""}${f.also ? " · shared edit" : ""}`);
        for (const path of new Set(during.map(pathOf))) r.out("Author unclear · kept by Undo  " + path);
        for (const f of outside) r.out("Outside Git  " + pathOf(f));
        for (const e of errors) r.out("Could not read " + JSON.stringify(e.place) + " · " + JSON.stringify(e.error));
        if (note) r.out(note);
        return;
      }
      if (sub === "tools") {
        await chatRow(client, need(id, "chats tools <id> [turn]"));
        const startedBusy = !!(await chatActivity(client, id));
        const { turn, tools } = await savedTools(client, id, rest);
        const busy = startedBusy || !!(await chatActivity(client, id));
        if (json(r, { id, turn, busy, tools })) return;
        if (busy) r.out("This chat was busy during the check. Saved results may be incomplete.");
        if (turn == null) return r.out("This chat has no turns.");
        r.out(`Turn ${turn} · ${tools.length} saved tool call${tools.length === 1 ? "" : "s"}`);
        tools.forEach((tool, i) => r.out(`${i + 1}. ${toolLine(tool)}`));
        return;
      }
      if (sub === "recovery") {
        if (rest.length) throw new CliError("usage: filament chats recovery <id>", EXIT.usage);
        await chatRow(client, need(id, "chats recovery <id>"));
        const { turns } = await client.get(`/sessions/${encodeURIComponent(id)}/transcript?limit=2&work=0`);
        const last = turns.at(-1);
        const source = last?.accountRecoveryOf != null && !last.accountRecovery
          ? turns.find((t) => t.turnId === last.accountRecoveryOf) : last;
        const recovery = source?.accountRecovery || null;
        const agent = recovery ? source.accountChoice?.agent ?? null : null;
        const busy = !!(await chatActivity(client, id));
        if (json(r, { id, busy, turn: last?.n ?? null, source: recovery ? source.n : null, agent, recovery })) return;
        if (busy) r.out("This chat is busy. Check again when it is idle.");
        if (!recovery) r.out("No account interruption recorded for the latest turn.");
        else if (recovery.state === "continued") r.out(`Continued on ${recovery.to} in turn ${recovery.turn}. Review the result before sending anything else.`);
        else {
          r.out(`Paused on ${recovery.from}. ${recovery.reason} Check the work before sending only what remains.`);
          if (agent && /^[a-z0-9_][\w.-]*$/i.test(agent)) r.out(`Review accounts with filament agents order ${agent}`);
        }
        return;
      }
      if (sub === "show") {
        if (rest.length) throw new CliError("usage: filament chats show <id>", EXIT.usage);
        const { row, project, outsideId } = await chatRow(client, need(id, "chats show <id>"));
        const canUndo = !!row.projectMove && !(await chatActivity(client, id));
        const info = {
          id: row.id, title: row.title || "", projectId: row.project, project, cwd: row.cwd,
          outside: !!outsideId && row.project === outsideId, previousProject: row.previousProject || null, canUndo,
        };
        if (!json(r, info)) r.out(`Chat ${row.id} · ${info.title}\nProject  ${project} (${info.projectId})\nFolder   ${info.cwd || "—"}\nUndo move  ${canUndo ? "Preview with --undo" : "Unavailable"}`);
        return;
      }
      if (sub === "projects") {
        if (id !== undefined) throw new CliError("usage: filament chats projects", EXIT.usage);
        /** @type {any[]} */
        const projects = (await client.get("/memory/projects")).projects || [];
        const list = projects.filter((p) => p.cwd && !p.archived && !p.outside && p.id !== "none")
          .map((p) => ({ id: p.id, name: p.name || p.cwd, cwd: p.cwd }));
        if (!json(r, list)) r.out(list.length ? table([["ID", "NAME", "FOLDER"], ...list.map((p) => [p.id, p.name, p.cwd])]) : "No projects yet.");
        return;
      }
      if (!sub || sub === "archived" || sub === "search") {
        const query = sub === "search" ? need(r.words.slice(1).join(" ").trim(), "chats search <words>") : "";
        const filter = query ? `&q=${encodeURIComponent(query)}` : sub === "archived" ? "&archived=only" : "";
        const page = await client.get(`/memory/sessions?limit=20&client=harness&outside=1${filter}`);
        /** @type {any[]} */
        const list = page.sessions || [];
        const projectName = (/** @type {any} */ s) => page.outsideProject && s.project === page.outsideProject ? "No Project" : s.projectName;
        if (json(r, list.map((s) => ({ id: s.id, title: s.title || "", project: projectName(s) || s.cwd || "", lastAt: s.lastAt || null, turns: s.turns || 0, pinned: !!s.pinned, threadOf: s.threadOf || null, threads: Number(s.threads) || 0 })))) return;
        // The marks before the name and after it, the name cut to what they leave of 60 characters, so they always show.
        const title = (/** @type {any} */ s) => {
          const head = `${s.pinned ? "(pinned) " : ""}${s.threadOf ? `(thread of ${s.threadOf}) ` : ""}`;
          const n = Number(s.threads) || 0;
          const tail = n ? ` · ${n} thread${n === 1 ? "" : "s"}` : "";
          return `${head}${String(s.title || s.preview || "").slice(0, Math.max(0, 60 - head.length - tail.length))}${tail}`;
        };
        const empty = query ? "No chats matched." : sub === "archived" ? "No chat is archived." : "No chats yet: filament chat --model <name> <message> starts one.";
        r.out(list.length ? table([["ID", "WHEN", "TITLE", "PROJECT"], ...list.map((s) => [s.id, when(s.lastAt), title(s), projectName(s) || ""])]) : empty);
        return;
      }
      const usage = "chats search <words> | chats stop|reset|archive|unarchive|detach|pin|unpin <id> | chats attach <id> --to <lead> | chats rename <id> <title>";
      if (sub === "move") return moveChat(r, client, need(id, MOVE_USAGE));
      need(id, usage);
      const chat = `/sessions/${encodeURIComponent(String(id))}`;
      // Reset (the owner's of 12-19): the coding agent's next turn starts a fresh session from Filament's copy.
      if (sub === "reset") {
        /** @type {any} */
        const done = await client.post(`${chat}/reset`, {});
        if (!json(r, done)) r.out(`Chat ${id}: ${done.note}.`);
        return;
      }
      if (sub === "stop") {
        /** @type {any} */
        const done = await client.post(`${chat}/stop`, r.flags.force === true ? { force: true } : {});
        const stopped = !!done?.stopped || (Array.isArray(done?.runs) && done.runs.length > 0);
        if (!json(r, done)) r.out(stopped ? `Chat ${id}: its turn is ${r.flags.force === true ? "force-stopped" : "stopped"}.` : `Chat ${id} has no turn running.`);
        return;
      }
      if (sub === "archive") {
        // The page's Archive (app/thread-archive.js `archive`): --threads is its Archive all, none its Only this chat,
        // whose threads stay — read from the plan its dialog asks with, before the chat goes.
        const threads = r.flags.threads === true;
        /** @type {any} */
        const plan = threads || r.flags.json === true ? null : await client.get(`${chat}/archive`);
        /** @type {any} */
        const done = await client.post(`${chat}/archive`, { threads });
        if (!json(r, done)) r.out(archivedSaid(String(id), done, plan?.threads?.length || 0));
        return;
      }
      if (sub === "detach") {
        /** @type {any} */
        let done;
        try {
          done = await client.post(`${chat}/detach`, {});
        } catch (/** @type {any} */ e) {
          // A chat that is no thread: a wrong id for this command, not a chat that is busy.
          if (e?.body?.noThread === true) throw new CliError(`chat ${id} is no thread: it has no lead to detach from (filament chats marks a thread "(thread of <id>)")`, EXIT.usage);
          throw e;
        }
        if (!json(r, done)) r.out(`Chat ${id} is detached from its lead ${done?.lead}: a chat of its own now, letters between them stop. It keeps its folder and its branch.`);
        return;
      }
      if (sub === "attach") {
        const lead = flagValue(r.flags, "to").trim();
        if (!lead) throw new CliError(`usage: filament chats attach <id> --to <lead>`, EXIT.usage);
        /** @type {any} */
        let done;
        try {
          done = await client.post(`${chat}/attach`, { lead });
        } catch (/** @type {any} */ e) {
          // Of another project: the move that names its lead makes it the thread.
          if (e?.body?.cannot === true) throw new CliError(`chat ${id}: ${e.body.error}`, EXIT.usage, e.body);
          if (e?.body?.move === true) throw new CliError(`Chat ${id} is in another project than ${lead}: filament chats move ${id} --project ${e.body.project} --lead ${lead} moves it there and makes it the thread.`, EXIT.usage, e.body);
          throw e;
        }
        if (!json(r, done))
          r.out(done.already ? `Chat ${id} is a thread of ${lead} already.` : `Chat ${id} is a thread of ${lead} now${done.from ? `, no more of ${done.from}` : ""}: letters between them flow, and its agent is told with its next message. It keeps its folder.`);
        return;
      }
      /** @type {Record<string, [string, any, string]>} */
      const display = {
        unarchive: ["archived", false, `Chat ${id} is back in the list.`],
        pin: ["pinned", true, `Chat ${id} is pinned.`],
        unpin: ["pinned", false, `Chat ${id} is no longer pinned.`],
        rename: ["title", rest.join(" ").trim(), `Chat ${id} is named "${rest.join(" ").trim()}".`],
      };
      if (!Object.hasOwn(display, sub)) throw new CliError(`no chats command "${sub}" — usage: filament ${usage}`, EXIT.usage);
      const [key, value, words] = display[sub];
      if (sub === "rename" && !value) throw new CliError(`say its name: filament chats rename ${id} <title>`, EXIT.usage);
      // The sidebar's own write (display.*, PATCH /sessions/:id/settings): the chat's layer, which a turn running there
      // does not hold up.
      /** @type {any} */
      const done = await client.patch(`${chat}/settings`, { patch: { display: { [key]: value } } });
      // Brought back, a chat brings back the threads its Archive all archived with it, named in the answer, and each
      // folder archiving put away that git did not make again, with where and why: back all the same.
      const back = Array.isArray(done?.threadsBack) ? done.threadsBack.map(String) : [];
      /** @type {{ id: string, folder: string, branch: string, error: string }[]} */
      const notMade = Array.isArray(done?.foldersNotMade) ? done.foldersNotMade : [];
      const brought = back.length ? `Chat ${id} and its ${back.length === 1 ? "thread" : `${back.length} threads`} archived with it are back in the list (${back.join(", ")}).` : words;
      const folders = notMade.map((f) => `git did not make the folder of ${f.id} again (${f.folder} on ${f.branch}: ${f.error}); a message there tries again.`);
      const said = [brought, ...folders].join("\n");
      if (!json(r, { id, [key]: value, settings: done?.flat ? { [`display.${key}`]: done.flat[`display.${key}`] } : undefined, ...(back.length ? { threadsBack: back } : {}), ...(notMade.length ? { foldersNotMade: notMade } : {}) })) r.out(said);
    },
  },
  {
    name: "repositories",
    usage: REPOSITORIES_USAGE,
    summary: "Select project repositories and manage coordinated worktrees",
    more: REPOSITORIES_HELP,
    async run(r) {
      const { client } = await ready(r);
      // A folder named here is resolved here, as `chat --folder` resolves it; one on another machine goes as typed.
      const folder = flagValue(r.flags, "folder");
      const done = await runRepositories(client, r, folder ? (client.remote ? folder : resolve(folder)) : client.remote ? await folderThere(client) : process.cwd());
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "threads",
    usage: THREADS_USAGE,
    summary: "A chat's threads and its lead, what each does now and where it runs; one started as its agent's thread tool starts one; their letters",
    more: [
      "filament threads <chat>                     its lead, and each thread its agent started: id, title, waits on you, at work or rests,",
      "                                            its machine where it runs on another (its state there, or that it does not answer),",
      "                                            its branch (one on another machine: the branch its work comes back onto), archived",
      "filament threads new <chat>                 an empty thread of that chat, as its menu's New child thread… makes one: in",
      "                                            the chat's own folder, on its model, its first message yours. --title names it;",
      "                                            --tell tells the chat's agent of it, with its id",
      "filament threads start <chat> --brief <w>   a thread of that chat, as its agent's thread tool starts one: --title, --as",
      "                                            <tag> (an orchestrator leads the thread; one of your agents runs it as a Custom",
      "                                            agent, in the chat's mode), --model, --provider, --effort, --folder,",
      "                                            --on-machine <name> (another machine kept for its agents),",
      "                                            --notify (its first finished reply comes to the chat as a letter)",
      "  --yes                                     the person's yes for a folder that is not the chat's own: their press while the",
      "                                            desktop app runs, as the card's Allow is",
      "  --copy                                    the person's yes for a project's first copy to that machine: their press while the",
      "                                            desktop app runs, as Run on's send is",
      "filament threads letters <chat>             the chat's letters with its threads and its lead",
      "filament threads request-view <stand-in> --machine <starter>    request read-only access to a thread on another host",
      "filament threads view <stand-in> --machine <starter> [--before <turn>]    read one approved page",
      "filament threads views                      list pending and active views on this host as its owner",
      "filament threads allow-view <id>            allow 15 minutes here (use Settings while the desktop app runs)",
      "filament threads end-view <id>              deny a pending request or stop an active view here",
      "filament threads back <thread>              a thread on another machine: what it changed in its copy there since its work last",
      "                                            came back, brought onto its branch here now (each of its turns there ending brings it",
      "                                            too); never into its lead's folder. Exit 5 where a later try may bring it",
      "A start is held to the tool's own checks: the chat's switch for the thread tool, how deep threads go (two levels).",
      "Agents can keep exchanging letters with the envelope tool while you're away.",
      "Use filament chat --chat <id> to write in a thread here. For a remote thread, write on its machine.",
    ].join("\n"),
    async run(r) {
      const { client } = await ready(r);
      const done = await runThreads(client, r);
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "desk",
    usage: DESK_USAGE,
    summary: "Other machines' chats in this computer's left bar: each machine's listed, or left out",
    more: [
      "filament desk                    the other machines this computer's desktop app drives, each with whether its",
      "                                 chats and threads are listed in the app's left bar (all are, by default)",
      "filament desk map                saved desktop links and incoming permissions by machine ID, without contacting peers",
      "filament desk hide <machine>     its chats left out of the left bar and its search: the machines menu at the top",
      "                                 of the app opens that machine, whose chip still counts what needs you there",
      "filament desk show <machine>     its chats listed in the left bar again",
      "A machine is named by its name or its id. The machines are the desktop app's own; the switch is the data folder's",
      "ui.desk.hidden, which the left bar's Machines, a machine's ⋯ in the machines menu and its card in Settings › Remote",
      "access move too. It is this computer's: --machine names none.",
    ].join("\n"),
    async run(r) {
      if (machineOf(r.flags)) throw new CliError("it lists and moves this computer's own left bar: run it on the computer whose desktop app it is, without --machine or FILAMENT_MACHINE", EXIT.usage);
      const { client } = await ready(r);
      const done = await runDesk(client, r);
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "chat",
    usage: "chat [--chat <id>] [--model <name>] [--folder <path>] <message>",
    summary: "Send a chat its message and print the reply as it comes (a new chat where --chat names none)",
    more: "Use filament chat --chat <id> \"/goal status\" to review the full instructions in that chat. Use \"/goal slice <text>\" to edit the scope or \"/goal accept\" to start it. The original requirements still apply.\nFor a paste-ready reply, ask the agent to put the text in a draft fence. The terminal prints Markdown. Open the chat in Filament to use Copy draft and Wrap lines.\nA plain new chat starts in No Project on the chosen machine. For a local chat, --folder . uses your terminal folder. With --machine, give the full path there. The remote server resolves relative paths.\nFor coordinated worktrees, use the same --folder as the repository preview. Without it, the source defaults to the terminal folder locally or the newest chat’s folder on the remote machine. See filament repositories --help.\nThe chat runs on --model (filament models lists them), else on the model new chats start on where one is chosen (filament set model.name <model> --defaults). The reply prints as it comes; what the agent runs is said on stderr. The message is the words after the flags, or stdin where there are none. Its chat's id is said at the end: --chat <id> goes on with it. While a turn runs, use filament chat --chat <id> \"/btw <question>\" to ask a read-only fork on the same model and effort. It also works between turns while the fork is available. Other messages wait for you to retry after the turn ends (exit 5). Where the agent asks you something — a permission, a question — at a terminal it is asked here, its answers numbered, and the turn goes on; with no terminal the command says so and ends (exit 4), naming the ask: answer it in the harness (filament open), where the turn waits, or by its id (POST /api/sessions/<chat>/asks/<ask>/answer).",
    async run(r) {
      const { client } = await ready(r);
      let content = joinChatWords(r.words).trim();
      if (!content && !r.term.tty) content = await readAll(r.term.input);
      need(content, "chat [--chat <id>] [--model <name>] [--folder <path>] <message>");
      const worktree = chatWorktree(r.flags);
      let id = flagValue(r.flags, "chat");
      const side = parseSubagentCommand(content);
      if (side?.command === BTW_WORD) {
        if (!id || side.action !== "btw") throw new CliError('Use filament chat --chat <id> "/btw <question>" in a chat that has a reply.', EXIT.usage);
        const reply = /** @type {any} */ (await client.post(`/sessions/${encodeURIComponent(id)}/btw`, { prompt: side.prompt }, { signal: r.signal }));
        if (!json(r, reply)) {
          r.write(reply.text + (reply.text.endsWith("\n") ? "" : "\n"));
          r.err(`(Side question · ${[reply.upstream, reply.model, reply.effort].filter(Boolean).join(" · ")})`);
        }
        return;
      }
      if (!id) {
        // With no --model, the model new chats start on (Settings › General, `ui.newChatModel`), where one is chosen and
        // the picker offers it; one it does not offer now is said, and Filament picks as for a chat with none.
        let model = flagValue(r.flags, "model");
        if (!model) {
          const start = await newChatModelNow(client);
          model = start.model;
          if (start.notOffered) r.err(`(new chats start on ${start.notOffered}, which is not offered now — filament models lists what is; this chat starts on Filament's pick)`);
        }
        /** @type {any} */
        const made = await client.post("/sessions", {
          cwd: await chatFolder(r, client, !!worktree),
          ...(model ? { model } : {}), ...(worktree ? { worktree } : {}),
        }, worktree ? { timeoutMs: CHECKOUT_WAIT, signal: r.signal } : undefined);
        id = String(made.id);
      }
      const chat = `/sessions/${encodeURIComponent(id)}`;
      // A turn needs no inbound key (guards.js markSessionTurn): none is read, and none leaves the machine.
      let said = false;
      /** Words printed with no line's end after them yet: a question asked here starts on a line of its own. */
      let open = false;
      /** @type {string | null} */
      let failed = null;
      let interrupted = false;
      /** What the agent asks the person, where its turn waits for them and no one is at a terminal here. @type {string | null} */
      let asked = null;
      /** The asks answered here, each once. @type {Set<string>} */
      const answered = new Set();
      /** The asks the chat waits on, as Filament lists them; null where it lists none (one from before the list). */
      const waiting = async () => {
        try {
          /** @type {any} */
          const j = await client.get(`${chat}/asks`);
          return /** @type {any[]} */ (j?.asks || []);
        } catch (/** @type {any} */ e) {
          if (e instanceof CliError && e.code !== EXIT.interrupted) return null;
          throw e;
        }
      };
      /** One ask answered at the terminal, through the asks route. @param {any} ask */
      const answer = async (ask) => {
        answered.add(ask.id);
        if (open) r.write("\n");
        open = false;
        return answerAt(r.term, ask);
      };
      /**
       * The asks a turn waits on while it runs — a coding agent's question, a sub-agent's call — answered here, each
       * through the asks route; the turn goes on as each is. One refused (answered in the harness meanwhile) is said.
       * @param {string} what  the ask that came, in a few words
       */
      const answerWaiting = async (what) => {
        const list = await waiting();
        if (!list) throw new CliError(`the agent asks you: ${what} — answer it in the harness (filament open), where its turn waits`, EXIT.needsPerson);
        for (const ask of list) {
          if (ask.from === "chat" || answered.has(ask.id)) continue;
          const body = await answer(ask);
          await client.post(`${chat}/asks/${encodeURIComponent(ask.id)}/answer`, body).catch((/** @type {any} */ e) => {
            if (!(e instanceof CliError) || e.code === EXIT.interrupted) throw e;
            r.err(`  (ask ${ask.id} not answered: ${e.message})`);
          });
        }
      };
      // As typed: the person's own words go past the chat's questions before a send — its cache gone cold, a model
      // switched (the review of 9fc83b83a: `--chat` five minutes on was refused with a question nobody here could answer).
      // The chat's own turn that pauses on an ask goes on in the answer's: read as the first was.
      /** @type {{ path: string, body: any } | null} */
      let next = { path: `${chat}/turns`, body: { content, stream: true, runEvents: true, sendAsIs: true } };
      while (next) {
        const { path, body } = next;
        next = null;
        const stop = new AbortController();
        /** The chat's own turn paused on its ask: its reply ends, and the answer's turn goes on with it. */
        let paused = false;
        /** The asks answered while the turn waits on them, one after another. @type {Promise<void>} */
        let answering = Promise.resolve();
        /** @type {any} */
        let broke = null;
        /** The turn's reply came: a stream that drops after it leaves the turn going on there. */
        let began = false;
        await client
          .stream(path, body, (event, d) => {
            began = true;
            // Each event by its data's type, as the harness page reads it (lib/api.js readReply).
            const type = d?.type || event;
            const ev = type === "filament_run" ? d?.event : null;
            if (type === "content_block_delta" && d?.delta?.type === "text_delta") {
              const text = String(d.delta.text || "");
              r.write(text);
              said = true;
              if (text) open = !text.endsWith("\n");
            } else if (ev?.type === "tool-start") r.err(`  · ${ev.name || "a tool"}${ev.args ? ` ${cut(String(ev.args), 120)}` : ""}`);
            else if (ev?.type === "tool-end" && ev.ok === false) r.err(`  · ${toolLine(toolSummary(ev))}`);
            else if (ev?.type === "compaction" && !ev.own) {
              if (ev.result === "cleared") r.err(`  · Cleared ${ev.cleared} older tool result${ev.cleared === 1 ? "" : "s"}`);
              else if (ev.result === "held" && ev.instant) r.err("  · Still at the compaction line: Instant fold keeps every text and the newest round whole");
              else if (ev.result === "held") r.err(`  · Still at the compaction line because ${ev.reason || "the newest work"} must stay`);
              else if (ev.error) r.err(`  · Could not compact ${ev.earlier ? "earlier turns" : "older rounds"}. ${ev.error}`);
              else if (ev.earlier && ev.toTurn) r.err(`  · ${ev.method === "fold" ? "Folded" : "Summarized"} turns ${ev.fromTurn}–${ev.toTurn}${ev.together ? ` and ${ev.method === "fold" ? "summarized " : ""}rounds ${ev.fromRound}–${ev.toRound}` : ""}${ev.refusal && ev.earlierBy ? ` by ${ev.earlierBy}` : ""}`);
              else if (ev.toRound && ev.instant) r.err(`  · Rounds ${ev.fromRound}–${ev.toRound} folded, no model call: ${ev.shortened ? "tool results removed, the oldest text shortened to fit the window" : "tool results removed, text kept whole"}`);
              else if (ev.toRound && ev.method === "fold") {
                const saved = ev.saved == null ? "" : ev.saved ? " · originals saved" : " · originals not saved";
                const cost = Number.isFinite(ev.costUsd) ? ` · fold cost $${ev.costUsd}` : "";
                r.err(`  · Rounds ${ev.fromRound}–${ev.toRound} folded without a model: ${ev.reason}${saved}${cost}`);
              }
              else if (ev.toRound) r.err(`  · Summarized rounds ${ev.fromRound}–${ev.toRound}${ev.refusal && ev.by ? ` by ${ev.by}` : ""}`);
              if (!ev.error && ev.refusal) r.err(`  · ${ev.refusal.message}`);
              if (ev.roundsRefusal) r.err(`  · ${ev.roundsBy} summarized the older rounds. ${ev.roundsRefusal.message}`);
              if (ev.otherFailure) r.err(`  · Could not compact ${ev.otherFailure.earlier ? "earlier turns" : "older rounds"}. ${ev.otherFailure.error}`);
            }
            // What the agent asks the person: the chat's own turn's ask ends its reply; a coding agent's, or a sub-agent's,
            // waits with no end of its own (the review of 9fc83b83a: the command printed nothing and never returned). At a
            // terminal each is asked here; else it is said, and left to the harness or the asks route.
            else if (ev?.type === "ask" || ev?.type === "subagent-ask") {
              const waits = ev.type === "subagent-ask" || ev.waits === true;
              if (!r.term.tty) {
                asked ??= askedOf(ev);
                if (waits) stop.abort();
              } else if (!waits) paused = true;
              else
                answering = answering
                  .then(() => answerWaiting(askedOf(ev)))
                  .catch((/** @type {any} */ e) => {
                    broke ??= e;
                    stop.abort();
                  });
            } else if (type === "error") {
              failed = String(d?.error?.message || "the turn failed");
              interrupted = !!d?.error?.accountRecovery;
            }
            // The reply is whole: a run that waits on a question stays open — the CLI does not.
            else if (type === "message_stop") setTimeout(() => stop.abort(), 300).unref?.();
          }, { signal: stop.signal, idleMs: r.quietMs ?? QUIET_MS })
          .catch((/** @type {any} */ e) => {
            if (e?.name === "AbortError") return;
            // Nothing came — no words, no ping — for that long: the connection is gone where nothing said so, and the
            // turn may go on there (the swarm's review of 11-10: the command waited for ever).
            if (e?.idle) {
              if (open) r.write("\n");
              open = false;
              throw new CliError(`Nothing came from Filament for ${Math.round((r.quietMs ?? QUIET_MS) / 1000)} s: the connection went quiet, and the turn may go on there (chat ${id}). filament chat --chat ${id} <message> goes on with it once it ends.`, EXIT.failed);
            }
            if (!began || e instanceof CliError) throw e;
            // The connection dropped mid-reply (the network gone, the laptop asleep): the turn goes on there, said so
            // (the sv-live hunt's: the bare network error read as the turn's end).
            if (open) r.write("\n");
            open = false;
            throw new CliError(`The connection dropped mid-reply (${e?.cause?.message || e?.message || e}): the turn goes on in Filament (chat ${id}). filament chat --chat ${id} <message> goes on with it once it ends.`, EXIT.failed);
          });
        await answering;
        if (broke) throw broke;
        if (!paused || r.signal?.aborted) break;
        const own = (await waiting())?.find((x) => x.from === "chat" && !answered.has(x.id));
        if (!own) break;
        next = { path: `${chat}/asks/${encodeURIComponent(own.id)}/answer`, body: { ...(await answer(own)), stream: true, runEvents: true } };
      }
      if (said && open) r.write("\n");
      if (r.signal?.aborted) throw new CliError(`Stopped watching: the turn goes on in Filament (chat ${id}).`, EXIT.interrupted);
      if (interrupted) r.err(`Work started. Check filament chats recovery ${id} before sending anything else. Do not repeat the original request.`);
      else r.err(`(chat ${id} — filament chat --chat ${id} <message> goes on with it)`);
      if (asked) {
        // Named by its id, and the route that answers it: a script, or an agent that ran the command, answers it there.
        const list = (await waiting()) || [];
        const ids = list.map((x) => `${x.id} (${x.options?.length ? x.options.map((/** @type {any} */ o) => o.id).join(" | ") : "words"})`);
        throw new CliError(`the agent asks you: ${asked} — answer it in the harness (filament open), where its turn waits${ids.length ? `, or by POST /api/sessions/${id}/asks/<ask>/answer { choice | words }: ${ids.join(", ")}` : ""}`, EXIT.needsPerson);
      }
      if (failed) throw new CliError(failed, EXIT.failed);
    },
  },
  {
    name: "library",
    usage: "library agents | connectors | skills | plugins | workflows …",
    summary: "The Library and its kin: saved agents and orchestrators, connectors (MCP servers), skills, plugins and saved workflows — list, show, add, change, remove",
    more: [
      `filament ${AGENTS_USAGE}`,
      "  add <tag> --name <name> --good-for <words> [--thinks <words>] [--may read|copy|edit] [--models a,b or none]",
      "      [--sees none|folded|window] [--tools-off shell,browser,web,mcp,visuals,space] [--may-run <command or JSON list>]",
      "      [--skills a,b=demand or none: your Library's skills it carries wherever it runs, each whole in its",
      "      instructions, or <name>=demand to be loaded when it needs it] [--from <tag>: a copy of that agent]",
      "  edit <tag> takes the same fields; a shipped agent also --put-back <fields> or --reset (as it ships)",
      "  --may read allows inspection and assigned checks. Use --may copy for tests in a disposable copy, even",
      "  outside Git or before the first commit. Git must be installed. Shared dependency folders can change.",
      "  The chat's permissions still apply. --may edit can return changes.",
      "  use <tag> on|off: whether your agent may use it by itself, in every chat that has not chosen its own",
      "  a chat runs as one of yours or Filament's too, a Custom agent: its words lead the chat and the chat's mode decides",
      "  what it may change; the model picker's Custom tab, or: filament set model.meta <tag> --chat <id>",
      "  an orchestrator leads a chat on the model it runs on (--models), its workers sub-agents; a chat picks it in the",
      "  model picker's Orchestrators tab, or: filament set model.meta <tag> --chat <id>. add <tag> --orchestrator --name <name>",
      "      --good-for <words> [--thinks <how it leads>] [--may read|edit] [--models a,b or none] [--workers-models a,b]",
      "      [--ask <tags>, none, or default: the workers it may ask] [--parallel on|off: its workers that change files",
      "      run side by side with no card] [--skills a,b=demand: its own, said with its words at each turn's start; its",
      "      workers carry their own]; edit takes the same, a shipped one also --put-back workers",
      `filament ${CONNECTORS_USAGE}`,
      "  events [list | revoke <grant-id> [--yes]] [--project <folder | name | id> | --chat <id>]",
      "      list includes webhook delivery status. --chat lists direct grants only. Create access in Library › Plugins & Connectors.",
      "  add <name> --command <program> [--args a,b, or a JSON list] [--cwd <dir>] | --url <address> [--type sse] [--note <words>]",
      "      the program alone: its arguments in --args (--args=--stdio, or a JSON list, for one that starts with --)",
      "      env and headers, which may hold keys, only on stdin: --json-stdin {\"env\": {…}} or {\"headers\": {…}}",
      "      [--startup-timeout <s>: 15 unless given] [--tool-timeout <s>: none unless given, a call runs until it answers]",
      "      [--tools-off a,b: its tools no agent is given]",
      "  edit <name> takes the same fields and keeps the rest (env and headers by name; null takes one out; --note \"\" and",
      "      --tools-off \"\" clear)",
      "  show <name> --chat <id> shows startup problems, including missing launchers and host requirements.",
      "  A plugin can ship a connector switched off. where <name> shows its switches. off <name> --chat <id>",
      "      disables just that connector for one chat. test checks it once without changing the switch.",
      "  on, off; inherit takes back the place's switch alone; test connects and lists its tools; remove on one from beneath",
      "      clears all the place says of it (switch, account, loading, note); tidy takes out of the place's list what its",
      "      chats cannot read",
      "  no --chat or --project: every chat (your defaults); sign-ins stay the page's (Library › Plugins & Connectors)",
      "  where <name> (skills and plugins too): where it stands at every place, all chats, each Space and each project, and why",
      `filament ${SKILLS_USAGE}`,
      "  add --path <folder> | --git <repository> [--ref <branch>] | --make <name> [--description <words>]; added off, --on turns it on",
      "  on, off, inherit (back to what the place inherits); write <name> < SKILL.md (a skill you made, from stdin; --file <path>)",
      `filament ${PLUGINS_USAGE}`,
      "  on, off, inherit as skills; installing and uninstalling stay the page's (Library › Plugins & Connectors)",
      `filament ${FLOWS_USAGE}`,
      "  draft opens an editable copy in the chat. Only Start runs it. The alias library flows still works.",
      "--json-stdin hands in the route's JSON body from stdin, under the flags typed (efforts, sees.running, workers.byCard…).",
      "remove asks first: --yes where no one is at a terminal. A card that runs commands unasked, an orchestrator given more",
      "workers to ask or its file-changing workers side by side, a read-only orchestrator let change files or made a worker (or one",
      "made again under a read-only orchestrator's deleted tag), one more agent your agent may use by itself, a connector added, changed,",
      "switched on or tested, and a plugin switched on are refused here while the desktop app runs: they are the person's press on the",
      "page. filament models lists the models' names.",
    ].join("\n"),
    async run(r) {
      const [area, ...words] = r.words;
      const runs = { agents: runAgents, connectors: runConnectors, skills: runSkills, plugins: runPlugins, workflows: runFlows, flows: runFlows };
      if (!Object.hasOwn(runs, area || "")) throw new CliError("usage: filament library agents | connectors | skills | plugins | workflows … — filament help library", EXIT.usage);
      const { client } = await ready(r);
      const done = await runs[/** @type {keyof typeof runs} */ (area)](client, { ...r, words });
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "set",
    usage: SET_USAGE,
    summary: "Change a setting of one chat, of a project's chats, or your defaults for every chat (model.effort, loop.permissions…), as a chat's /set does",
    more: [
      "The setting is named as a chat's /set names it: its dotted name, or an ending of it alone (effort for model.effort).",
      "filament set model.effort high --defaults         every chat that has not chosen its own, from its next request",
      "filament set model.codexSpeed fast --chat <id>    inherit, standard or fast from the next turn, until changed",
      "filament settings show model.codexSpeed --chat <id>  availability, next choice and last request",
      "filament set loop.permissions ask --chat <id>      one chat, from its next turn (filament chats lists their ids)",
      "filament set privacy.learn off --project <folder>  a project's chats; a project holds only its repository's own",
      "                                                    settings (privacy.learn, privacy.index…), and says so",
      "filament set instructions.load off --chat <id>     the chat works without CLAUDE.md, AGENTS.md and the rest",
      "                                                    from its next compaction (a new chat from its start)",
      "filament set model.name <model> --defaults         the model new chats start on, on every device (ui.newChatModel)",
      "filament set model.effort --unset --chat <id>      back to what the layers below say",
      "filament set model.defaultCacheTtl 5m --defaults   shorten the one-hour default on supported Anthropic services",
      "filament set model.cacheTtl 1h-after --chat <id>   avoid rewriting warm history by waiting until the cache expires or earlier turns are replaced",
      "filament set model.cacheTtl 1h --chat <id>         next request, even mid-turn. A warm 5m prefix rewrites at 2x input",
      "filament set model.meta orchestrator --chat <id>   the chat runs as that orchestrator, or as a worker agent of yours",
      "                                                    or Filament's as a Custom agent (filament library agents lists",
      "                                                    them), on the first of its models that can run now; a",
      "                                                    model.name set on the chat is what it runs on then. --unset:",
      "                                                    its own agent again, from its next turn. Either is the",
      "                                                    person's press while the desktop app runs",
      "filament set model.name <model> --chat <id> --now  a turn running in that chat switches at its next step: on the",
      "                                                    same engine it goes on there (a level alone keeps the cache on",
      "                                                    Opus 5.5, Sonnet 5.5 and Fable 5.2, rules.effort.inPlaceModels);",
      "                                                    on another engine, provider or account it ends there and",
      "                                                    Filament starts the next turn on it, --carry <form> saying",
      "                                                    what it carries (into a coding agent words, fold, fold+2 or",
      "                                                    plain; into Filament's loop send, or fold to fold the copy",
      "                                                    first with no model call; either way handoff or side for a",
      "                                                    summary written first, --side-model <model> naming who writes",
      "                                                    a side summary this once; one that fails is not followed by",
      "                                                    another summary, and the next way that calls no model goes).",
      "                                                    Pending messages follow the switch. If the turn finishes first,",
      "                                                    held messages start the next turn. Check delivery in the chat.",
      "                                                    Without --now the running turn goes on, and its next turn uses it.",
      "                                                    --now answers this command's change alone: one that also moves",
      "                                                    a setting it did not set is refused, for the chat's card.",
      "filament settings show --defaults | --chat <id> | --project <p>  what holds there, each with where it comes from",
      "A value is typed as /set takes it: on or off, a number, a word, JSON for a list. A change that lets agents do more",
      "unasked (a looser mode, fewer commands refused, the second look off) is refused here while the desktop app runs:",
      "it is the person's press there.",
    ].join("\n"),
    async run(r) {
      const { client } = await ready(r);
      const done = await runSet(client, r);
      if (!json(r, done.json)) r.out(done.lines.join("\n"));
    },
  },
  {
    name: "settings",
    usage: "settings get <path> | settings set <path> <value> | settings show (--chat <id> | --project <p> | --defaults) | settings env",
    summary: "Read or change one of Filament's settings by its path (memory.enabled, telemetry.enabled…); show a chat's, a project's or your defaults'",
    more: "settings set takes the fields of server, agentLoop, observability, alerts, memory, ui, telemetry and experimental, the request rules every model's requests are shaped by (rules: rules.resilience.failover, rules.cache.ttl, rules.effort.default…, as the console's Rules page sets them; a provider's or a route's own overrides stay there), and sessions.resumeAfterRestart, sessions.idleWakeMinutes and sessions.commitTrailer; settings get reads any path, a credential masked. A value is true, false, a number, JSON, or words. A change that lets agents do more (a looser mode, a root folder, a way in) is refused here while the desktop app runs: it is the person's press there. A credential is never set here: the console's Settings seals it, and the console sets the headers every request is sent with (rules.headers.set). settings show --chat <id>, --project <folder | name | id> or --defaults lists the settings a chat's /settings lists, there: what is not Filament's default, a setting or a prefix named after show, or every one with --all, each with where it comes from; filament set changes one. settings env lists the variables passed to commands (agentLoop.envPass) and where each one's value comes from, never a value: one is pasted in Settings › Agent loop or on an agent's secret card, never here. Choose Settings › Appearance › Animations in the app. Motion pauses automatically when Filament can tell the chat is offscreen. Work continues.",
    async run(r) {
      const [sub, path, ...rest] = r.words;
      const { client } = await ready(r);
      if (sub === "show") {
        const done = await runShow(client, { words: r.words.slice(1), flags: r.flags });
        if (!json(r, done.json)) r.out(done.lines.join("\n"));
        return;
      }
      if (sub === "env") {
        /** @type {any} */
        const got = await client.get("/env-pass");
        if (!json(r, got)) r.out(envPassLines(got.names).join("\n"));
        return;
      }
      if (sub === "get") {
        need(path, "settings get <path>");
        // Its masked secrets left out: no part of a key or a token, whoever reads it (the review of 9fc83b83a).
        /** @type {any} */
        let v = unmasked(client.state?.config);
        for (const k of String(path).split(".")) v = v == null ? undefined : v[k];
        if (v === undefined) throw new CliError(`no setting "${path}"`, EXIT.usage);
        r.out(typeof v === "string" ? v : JSON.stringify(v, null, 2));
        return;
      }
      if (sub === "set") {
        need(path, "settings set <path> <value>");
        if (!rest.length) throw new CliError("usage: filament settings set <path> <value>", EXIT.usage);
        /** @type {any} */
        const done = await client.patch("/config/fields", { set: { [String(path)]: valueOf(rest.join(" ")) } });
        r.out([...(done.changes || [`${path} set`]), ...(done.restartNeeded ? ["It takes once Filament starts again."] : [])].join("\n"));
        return;
      }
      throw new CliError(`usage: filament settings get <path> | settings set <path> <value> | ${SHOW_USAGE} | settings env`, EXIT.usage);
    },
  },
  {
    name: "stop",
    usage: "stop [--force]",
    summary: "Stop Filament — once no turn runs, unless --force; the Filament app's, by quitting the app",
    async run(r) {
      const { client } = await ready(r);
      // The app starts its Filament again whenever it stops by itself (desktop/lib/supervisor.js): the app is quit
      // instead, as its tray's Quit does — which asks while a turn runs (the review of 9fc83b83a: `stop` came straight
      // back).
      if (client.state?.supervisor === "desktop") {
        // Another machine's app is quit on that machine: this command line's app is not the one that runs it.
        if (client.remote) throw new CliError(`The Filament app on ${client.remote.name} runs that Filament, and starts it again when it stops: quit it from its tray there.`, EXIT.failed);
        if (!r.runtime.electron) throw new CliError("The Filament app runs this Filament, and starts it again when it stops: quit it from its tray (Quit).", EXIT.failed);
        const { ELECTRON_RUN_AS_NODE: _asNode, ...env } = process.env;
        r.spawn(r.runtime.execPath, ["--quit"], { detached: true, stdio: "ignore", env }).unref();
        r.out("Asked the Filament app to quit: it asks you first where a turn runs.");
        return;
      }
      // systemd, or a Windows host's scheduled task or a Mac's launchd, starts its Filament again 3 s after it ends by
      // itself (filament service install): stopped through systemctl or the runner, on its own machine.
      if (SERVICES.includes(client.state?.supervisor)) {
        if (client.remote) throw new CliError(`${serviceName(client.state?.supervisor, client.state)} runs the Filament on ${client.remote.name}, and starts it again when it stops: run filament stop there (or filament service uninstall).`, EXIT.failed);
        return underSystemd(r, client, "stop");
      }
      /** @type {any} */
      const done = await client.post("/shutdown", r.flags.force === true ? {} : { ifIdle: true });
      // The JetBrains plugin starts its Filament again whenever it ends while its IDE is open (its FilamentSetup):
      // said, rather than a stop that comes straight back.
      const plugin = client.state?.supervisor === "plugin" ? " Your JetBrains IDE's Filament plugin starts it again while the IDE is open: close the IDE to keep it stopped." : "";
      r.out(`${done?.note || "Filament is stopping."}${plugin}`);
    },
  },
  {
    name: "restart",
    usage: "restart [--force]",
    summary: "Restart Filament — once no turn runs, unless --force — where something starts it again: the Filament app, or its service",
    async run(r) {
      /** @type {Awaited<ReturnType<typeof ready>>["client"]} */
      let client;
      try {
        ({ client } = await ready(r));
      } catch (/** @type {any} */ e) {
        // Nothing answers: where systemd's unit runs this data folder's Filament (filament stop stopped it), started
        // through systemctl, as filament start starts it.
        if (e?.code === EXIT.noFilament && !e?.body?.otherDataDir && !e?.body?.taken && !machineOf(r.flags) && (await startUnit(r))) return;
        throw e;
      }
      const by = client.state?.supervisor;
      if (SERVICES.includes(by) && !client.remote) return underSystemd(r, client, "restart");
      if (by !== "desktop" && by !== "plugin" && !SERVICES.includes(by))
        throw new CliError("Nothing starts this Filament again once it stops — it was started by hand: filament stop, then filament start (filament service install runs it as a service, which does: under systemd on a Linux server, a scheduled task on a Windows host, launchd on a Mac).", EXIT.failed);
      // The app, the JetBrains plugin while its IDE is open, or another machine's service, starts it again once it ends:
      // asked to stop, as Settings › About's Restart.
      /** @type {any} */
      const done = await client.post("/shutdown", r.flags.force === true ? {} : { ifIdle: true });
      const starter = by === "desktop" ? "the Filament app" : by === "plugin" ? "your JetBrains IDE's Filament plugin" : serviceName(by, client.state);
      r.out(`Filament is restarting: ${starter} starts it again in a few seconds${done?.inflight ? ` (${done.note})` : ""}.`);
    },
  },
  {
    name: "service",
    usage: "service [status | install | uninstall | logs]",
    summary: "Run Filament as a service on a Linux server, a Windows host or a Mac: started at boot, and again after a crash",
    more: [
      "On a Linux server:",
      "filament service install    write Filament's systemd user unit (~/.config/systemd/user/filament.service) and start it:",
      "                            at boot where lingering is on (it says how to turn it on), and again 3 s after it ends by",
      "                            itself. It runs the installed Filament by its stable path, so an update starts at the next",
      "                            restart; the data folder goes in it, and --port where given. A Filament this data folder",
      "                            runs by hand is stopped first, once no turn runs",
      "filament service status     whether it runs and starts at boot, what it runs, lingering, and its log's last lines",
      "filament service logs       its log as it comes (journalctl -f), until Ctrl+C",
      "filament service uninstall  stop it — once no turn runs, unless --force — and remove its unit",
      "With its unit installed, filament start, stop and restart go through systemctl.",
      "On a Windows host (install.ps1's Filament), the same commands run Task Scheduler's task \\Filament\\Filament: started",
      "at boot with no one logged in, as you without your password (S4U: no network shares, no Credential Manager), its",
      "runner starting Filament again 3 s after it ends by itself. Registering and removing it takes an administrator",
      "(a PowerShell opened as administrator, or SSH as one). Its log is <data folder>\\service\\server.log, which",
      "filament service logs follows. With its task installed, filament start, stop and restart go through its runner.",
      "On a Mac (install.sh's Filament), the same commands run launchd's LaunchAgent (~/Library/LaunchAgents/",
      "com.filamentdev.server.plist): started as you log in, its runner starting Filament again 3 s after it ends by",
      "itself. To start it at boot with no one logged in, install says the one sudo line that installs its LaunchDaemon.",
      "Its log is <data folder>/service/server.log, which filament service logs follows. With it installed, filament",
      "start, stop and restart go through its runner.",
      "On a Mac or a Windows PC with the app, the Filament app runs Filament, and starts it at logon.",
    ].join("\n"),
    run: (r) => runService(r),
  },
  {
    name: "update",
    usage: "update [--check | --version <v> | --back] [--force | --wait]",
    summary: "Update Filament for servers, as install.sh or install.ps1 installed it, to the newest release — or go back to the version before",
    more: [
      "filament update                the newest release, of the kind installed (with the memory engine, or without) and",
      "                               for the machine its build is for: downloaded, checked by the SHA-512 its feed gives",
      "                               (latest-server.yml; arm64's, a Windows host's latest-server-win32-x64.yml, a Mac's",
      "                               latest-server-darwin-arm64.yml) and unpacked beside the version that runs; current",
      "                               then points at it, and the Filament its service runs (systemd; a Windows host's",
      "                               scheduled task; a Mac's launchd) restarts on it once no turn runs (--force: now).",
      "                               One started by hand is told to start again",
      "filament update --check        only say whether a newer one is out",
      "filament update --version <v>  that release, older or newer — one kept beside is pointed at again, nothing downloaded",
      "filament update --back         current back to the version kept before, restarted the same way",
      "filament update --wait         the restart waits until no turn runs, asking again every few seconds, where it",
      "                               would be refused (exit 5) — another machine's desk updates it so",
      "The version before is kept and older ones removed, as its installer does. A download, a checksum or an unpack that",
      "fails changes nothing; nor does a release built on a newer glibc than this machine's. A version that does not",
      "come up under its service is left for the one before: current points back at it, and it is started again. A",
      "checkout updates with git pull; the Filament app updates itself.",
    ].join("\n"),
    run: (r) => runUpdate(r),
  },
  {
    name: "pair",
    usage: "pair [--view]",
    summary: "Pair another machine with this Filament: a code, and a link to open there (Settings › Remote access shows the same)",
    more: "The code is good for five minutes and one claim. On the other machine, open the link in a browser, or run `filament connect <link>` there. The device it makes drives this Filament as you do; --view makes one that reads alone. Run it on the machine Filament runs on: another machine starts no pairing here. While the Filament app runs, the code is made in it, in Settings › Remote access.",
    async run(r) {
      // This machine's own Filament, FILAMENT_MACHINE or not: a machine pairs devices with itself (the hunt of p1-cli).
      if (r.flags.machine || r.flags.url) throw new CliError("pair runs on the machine Filament runs on: run it there, or use Settings › Remote access on it", EXIT.usage);
      const client = await connect(r.dataDir, { signal: r.signal });
      /** @type {any} */
      const p = await client.post("/remote/pair", { scope: r.flags.view === true ? "view" : "full" }).catch((/** @type {any} */ e) => {
        // While the desktop app holds its key, its window makes the code (http/guards.js `doorRefused`): this is a program here.
        if (e?.body?.press) throw new CliError("the Filament app runs here, and makes the code while it runs: in it, Settings › Remote access › Pair with a code › Make a code (HTTP 403)", EXIT.failed, e.body);
        throw e;
      });
      if (json(r, p)) return;
      const mins = Math.max(1, Math.round((Number(p.expiresAt) - Date.now()) / 60_000));
      r.out(`Code ${p.code} — a ${p.scope === "view" ? "view-only" : "full"} device, for ${p.machine?.name || "this machine"}; good for ${mins} min, once.`);
      if (p.links?.length) {
        r.out(pairLinkWords(p).join("\n"));
        if (p.hostOnly) r.out(p.hostOnly);
      } else
        r.out(`No other machine reaches Filament on the network yet: turn on Settings › Remote access › Reach this machine on my network, and run this again for its links. Through tailscale serve or an SSH tunnel, open the pairing page at that address and type the code, or run there: filament connect <that address> ${p.code}`);
    },
  },
  {
    name: "connect",
    usage: "connect <link> | connect <address> <code> [--code <code>] [--fingerprint <SHA-256>] [--name <this device>]",
    summary: "Connect this command line to the Filament on another machine, by the link its `filament pair` or Settings › Remote access shows",
    more: "The device token it is handed is kept in remotes.json in this machine's data folder (yours alone to read) and never said. Then any command goes there with --machine <its name> (or --url <its address>, or FILAMENT_MACHINE): filament status --machine <name>. The machine at the address is asked who it is first, so the token goes to the one it was paired with alone. Over the network it is https: the link carries the certificate's fingerprint, and this command line trusts that certificate alone; an https address without the link takes --fingerprint, the one Settings › Remote access shows there (with none, the certificate's is said and nothing is sent). Plain http is for an address on this machine (an SSH tunnel).",
    async run(r) {
      const link = need(r.words[0], "connect <link> | connect <address> <code>");
      const row = await connectTo(r.dataDir, link, { code: flagValue(r.flags, "code") || r.words[1] || "", name: flagValue(r.flags, "name") || "", fingerprint: flagValue(r.flags, "fingerprint") || "" });
      if (json(r, shownRemote(row))) return;
      const named = /\s/.test(row.name) ? `"${row.name}"` : row.name;
      r.out(`Connected to ${row.name} at ${row.url} as "${row.device.name}" (${row.device.scope === "view" ? "view-only: it reads" : "full: it drives"}). Any command goes there with --machine ${named}: filament status --machine ${named}`);
    },
  },
  {
    name: "machines",
    usage: "machines [--json]",
    summary: "The Filaments on other machines this command line is connected to",
    async run(r) {
      const all = readRemotes(r.dataDir).map(shownRemote);
      if (json(r, all)) return;
      if (!all.length) return void r.out("No machine is connected: `filament connect <link>` connects one.");
      r.out(table([["name", "address", "as", "since"], ...all.map((m) => [m.name, m.url, `${m.device} (${m.scope})`, when(m.connectedAt)])]));
    },
  },
  {
    name: "disconnect",
    usage: "disconnect <machine>",
    summary: "Sign this command line out of a connected machine's Filament, and forget it",
    async run(r) {
      const gone = await disconnect(r.dataDir, need(r.words[0], "disconnect <machine>"));
      if (json(r, { machine: gone.remote.name, signedOut: gone.signedOut, why: gone.why })) return;
      r.out(gone.signedOut ? `Signed out of ${gone.remote.name}, and forgot it.` : `Forgot ${gone.remote.name}. It could not be told (${gone.why}): the device stays listed there until it is revoked in its Settings › Remote access.`);
    },
  },
  {
    name: "workspace",
    usage: "workspace widen <folder>... [--folder <copy>]",
    summary: "In a sparse copy Filament made for a helper: bring more of the project's folders into it",
    more: "A helper that edits in a big repository may work in a sparse copy: it holds the folders its work is in, and the files at the top and in their parent folders. widen brings in each folder named (a file stands for its folder), relative to this folder or absolute — what the helper changed stays as it is. It runs on the copy this folder is in (--folder names another), on this machine, with no Filament running.",
    async run(r) {
      const [sub, ...folders] = r.words;
      if (sub !== "widen" || !folders.length) throw new CliError("usage: filament workspace widen <folder>... [--folder <copy>]", EXIT.usage);
      const { widenTaskWorktree } = await import("../adapters/git/worktree.js");
      const w = await widenTaskWorktree(flagValue(r.flags, "folder") || process.cwd(), folders, { signal: r.signal });
      if (!w.ok) throw new CliError(w.error, EXIT.failed);
      if (json(r, { copy: w.dest, cone: w.cone, added: w.added, whole: w.whole })) return;
      r.out(w.whole ? "This copy holds every file of the project already." : w.added.length ? `Brought in ${w.added.map((f) => `${f}/`).join(", ")}. The copy holds ${w.cone.map((f) => `${f}/`).join(", ")}.` : `The copy holds those already: ${w.cone.map((f) => `${f}/`).join(", ")}.`);
    },
  },
  {
    name: "devices",
    usage: "devices [list | revoke <device> | rename <device> <name>]",
    summary: "The devices paired with this Filament — this computer's browsers paired by `filament open`, other machines' browsers, apps and command lines: list them, revoke one, rename one",
    more: "A device is named by its name (any case) or its id. Revoked, its token stops at once and what it holds open — a terminal, the live view — closes; it stays listed as revoked.",
    async run(r) {
      const [sub = "list", which, ...rest] = r.words;
      const { client } = await ready(r);
      /** @type {any[]} */
      const all = (await client.get("/remote/devices"))?.devices || [];
      /** The one device a word names, unrevoked first. @param {string | undefined} w */
      const one = (w) => {
        const word = need(w, `devices ${sub} <device>`);
        const hits = all.filter((d) => d.id === word || String(d.name).toLowerCase() === word.toLowerCase());
        const live = hits.filter((d) => d.revokedAt == null);
        const pick = live.length === 1 ? live[0] : hits.length === 1 ? hits[0] : null;
        if (!pick) throw new CliError(hits.length ? `"${word}" names ${hits.length} devices: give its id (filament devices --json)` : `no device "${word}" — filament devices lists them`, EXIT.usage);
        return pick;
      };
      if (sub === "list") {
        if (json(r, all)) return;
        if (!all.length) return void r.out("No device is paired: `filament pair` pairs one.");
        r.out(table([["name", "scope", "kind", "last seen", "state"], ...all.map((d) => [d.name, d.scope, d.kind, d.lastSeenAt ? `${when(d.lastSeenAt)}${d.lastSeenFrom ? ` from ${d.lastSeenFrom}` : ""}` : "never", d.revokedAt ? `revoked ${when(d.revokedAt)}` : "paired"])]));
        return;
      }
      if (sub === "revoke") {
        const d = one(which);
        /** @type {any} */
        const done = await client.del(`/remote/devices/${encodeURIComponent(d.id)}`);
        if (!json(r, done)) r.out(`Revoked ${d.name}: its token stops now, and what it holds open closes.`);
        return;
      }
      if (sub === "rename") {
        const d = one(which);
        /** @type {any} */
        const done = await client.patch(`/remote/devices/${encodeURIComponent(d.id)}`, { name: need(rest.join(" ").trim(), "devices rename <device> <name>") });
        if (!json(r, done)) r.out(`${d.name} is ${done?.device?.name} now.`);
        return;
      }
      throw new CliError("usage: filament devices [list | revoke <device> | rename <device> <name>]", EXIT.usage);
    },
  },
];

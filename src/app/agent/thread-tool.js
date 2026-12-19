// @ts-check
// The main agent's `thread` tool (core/threads.js, app/threads.js; the owner's of 11-09 and 11-11): it starts a chat of
// its own, linked to this one — an advisor it writes for reviews, a worker it hands a part to —, on the model, provider
// and effort it names, on a branch of its own beside this folder or in another folder, its first message the agent's
// brief. The two write each other letters
// with the envelope tool, no tag needed; nothing comes back by itself unless `notify` asks for the thread's first reply.
// One tool of Filament's own, the same for both engines: the loop offers it, and a coding agent reaches it over Filament's
// MCP server or as Cursor's custom tools (agent-tools.js). Offered to a harness chat's own agent while its
// `loop.tools.thread` switch is on, which a thread at the deepest level is started with off (app/threads.js) — never to
// a sub-agent, nor a chat of another machine's agents.
import { THREAD_LIMITS } from "../../core/threads.js";
import { GUIDE_ACTION } from "./tool-guides.js";
import { inNotice } from "../../core/notices.js";
import { SUBAGENT_EFFORTS } from "../../core/schema.js";
import { fromJudged } from "../../adapters/agents/asks.js";
import { SEND_COPY } from "./remote-agents.js";

export const THREAD = "thread";
/** A call where the chat starts no threads: no harness chat, a sub-agent's, or another machine's agents'. */
export const THREAD_OFF = "Not run: threads are started by a harness chat's own agent, and this is none.";
/** A call made after the person switched the tool off for the chat. */
export const THREAD_SWITCHED_OFF = "Not run: the person switched the thread tool off for this chat. Do the work here, or say in your answer which thread you would have started and why.";

export const THREAD_TOOL = Object.freeze({
  name: THREAD,
  description: "Start a linked chat for an independent workstream. Read the guide once before starting. For one bounded job use agent. Editing threads start at the last commit by default. Exchange letters via envelope.",
  input_schema: {
    type: "object",
    properties: {
      action: GUIDE_ACTION,
      title: { type: "string", description: `Up to ${THREAD_LIMITS.title} characters. Default first line.` },
      brief: { type: "string", description: `Required to start. Lead, scope and reporting, up to ${THREAD_LIMITS.brief} characters.` },
      as: { type: "string", description: "Orchestrator or custom agent tag." },
      model: { type: "string", description: "Model name. Default card then chat." },
      provider: { type: "string", description: "Provider or coding agent. Default this chat's if available." },
      effort: { type: "string", enum: [...SUBAGENT_EFFORTS], description: "Effort level. Default this chat's." },
      folder: { type: "string", description: "Absolute path on the chosen machine. Pass the current chat's folder to share its files." },
      notify: { type: "boolean", description: "Send the first reply back as a letter." },
    },
  },
});
/**
 * The tool where the chat may send work to a machine of this Filament's, as the agent tool takes `machine` there — a
 * fact of the chat, never of what is paired now (a18b): a thread started on another machine (app/remote-threads.js),
 * refused in words where none is paired or that machine takes none.
 */
export const THREAD_TOOL_THERE = Object.freeze({
  ...THREAD_TOOL,
  input_schema: {
    ...THREAD_TOOL.input_schema,
    properties: {
      ...THREAD_TOOL.input_schema.properties,
      machine: { type: "string", description: "Paired machine name or id. folder is there." },
    },
  },
});

/**
 * Where a call stands: the chat it starts from, the start as the threads runner answers it, whether the person's switch
 * leaves the tool on now, the folder a start would ask the person for (`asks`, app/threads.js), which the loop judges
 * the call by before it runs, and why a start would be refused whatever they answer (`refusal`, as the tool says it),
 * which the loop reads before it asks.
 * @typedef {{ chain: string, start: (input: import("../threads.js").ThreadStart, ctx: import("../threads.js").ThreadCtx) => Promise<import("../threads.js").ThreadStarted>,
 *   on?: () => boolean, asks?: (input: import("../threads.js").ThreadStart) => import("../threads.js").ThreadFolder | null,
 *   refusal?: (input: import("../threads.js").ThreadStart) => Promise<string | null> }} ThreadAt
 */
/**
 * The threads as the agents' tools reach them, wired once by the server: a start as the main agent's, whether a chat
 * starts threads at all, whether its `loop.tools` switch leaves the tool on now, the folder a start would ask for, and
 * why one would be refused whatever the person answers; and, for a start outside any turn (`folderYesOf`), what the
 * chat's mode and rules answer its agent's calls now (`judge`) and its mode (`mode`); a thread the person starts
 * themselves (`child`, app/threads.js).
 * @typedef {{ start: (chain: string, input: import("../threads.js").ThreadStart, ctx: import("../threads.js").ThreadCtx) => Promise<import("../threads.js").ThreadStarted>,
 *   child?: (chain: string, input: { title?: unknown }) => Promise<{ id: string, title: string, model: string, effort: string | null, folder: string }>,
 *   starts: (chain: string) => boolean, on: (chain: string) => boolean, asks?: (chain: string, input: import("../threads.js").ThreadStart) => import("../threads.js").ThreadFolder | null,
 *   refusal?: (chain: string, input: import("../threads.js").ThreadStart) => Promise<string | null>,
 *   judge?: (chain: string, calls: { name: string, input: any }[]) => "run" | "ask" | "refuse", mode?: (chain: string) => string | null }} ThreadDeps
 */

/**
 * What the person is asked where a thread would start in a folder that is not its starter's own (agent/loop.js
 * `judgedAs`, `folderAskOf`), in place of a write's words: one no project holds yet (`fresh`), else another project's.
 * @param {any} input  the call's @param {string} folder @param {boolean} [fresh]
 */
export function threadAskWords(input, folder, fresh = true) {
  const title = String(input?.title ?? "").replace(/\s+/g, " ").trim().slice(0, THREAD_LIMITS.title);
  const what = `May I start ${title ? `the thread “${title}”` : "a thread"} in ${folder}?`;
  return fresh
    ? `${what} No project holds that folder yet: it becomes one, made where it is not there — answer /allow to start it, or say what to do instead.`
    : `${what} It is not this chat's own folder: the thread's agent works there as this chat's does here — answer /allow to start it, or say what to do instead.`;
}

/**
 * Whether a thread's folder is asked for, from what the chat's switch and rules answer a write there (`verdict`): a
 * folder no project holds yet (`fresh`) asks whatever that write would do — Edit runs one inside the chat's folder
 * unasked, a rule or an always-allow another — unless the chat runs in Full access (`mode` auto); any other folder as
 * the write would. One rule for both engines: the loop's `admit` and a coding agent's `folderAskOf`.
 * @param {boolean} fresh @param {"run" | "ask" | "refuse"} verdict @param {string | null} mode
 * @returns {"run" | "ask" | "refuse"}
 */
export const folderVerdict = (fresh, verdict, mode) => (verdict === "run" && fresh && mode !== "auto" ? "ask" : verdict);

/**
 * The person's yes for a thread's folder in a coding agent's turn (app/threads.js `ThreadCtx`), from what its turn
 * gives Filament's tools (core/ports.js AgentToolCtx): the chat's switch judges a write there (`judgeNow`), and where
 * `folderVerdict` asks, the person answers the thread's own words on the turn's card (`askPerson`), judged again as the
 * switch moves while it waits. A switch that runs or refuses it answers in its own words, on its record (`permit`).
 * Null where no turn runs to ask in.
 * @param {Pick<import("../../core/ports.js").AgentToolCtx, "permit" | "judgeNow" | "modeNow" | "askPerson" | "signal">} turn
 * @param {any} input  the call's
 * @returns {import("../threads.js").ThreadCtx["folder"]}
 */
export function folderAskOf(turn, input) {
  const { permit, judgeNow, askPerson } = turn;
  if (!permit || !judgeNow || !askPerson) return null;
  return async ({ folder, fresh }) => {
    const calls = [{ name: "write", input: { path: folder, content: "" } }];
    const now = () => folderVerdict(fresh, judgeNow(calls), turn.modeNow?.() ?? null);
    if (now() !== "ask") return permit(calls, `start a thread in ${folder}`);
    /** The switch's answer where it moved while the card waited; null while it still asks. */
    const again = () => {
      const v = now();
      return v === "ask" ? null : { outcome: "answered", answers: { permission: { chosen: [v === "run" ? "allow" : "deny"] } }, reason: v === "run" ? "this chat's mode runs it now" : "this chat's mode refuses it now" };
    };
    const answer = await askPerson(fromJudged({ agent: "", tool: THREAD, words: threadAskWords(input, folder, fresh) }), { signal: turn.signal ?? null, again });
    const said = answer?.outcome === "answered" ? answer.answers?.permission : null;
    const chosen = Array.isArray(said?.chosen) ? said.chosen[0] : null;
    if (!chosen) throw new Error("the question was not answered");
    if (chosen !== "allow") throw new Error(answer.reason ? String(answer.reason) : `the person declined it${typeof said.words === "string" && said.words.trim() ? ` — "${said.words.trim().slice(0, 1500)}"` : ""}`);
    // A yes is judged again: read-only, or a deny rule, come since overrules it.
    if (judgeNow(calls) === "refuse") throw new Error("the person said yes, but this chat's mode or a rule refuses it now");
    return { asked: !answer.reason };
  };
}

/** A folder the chat's mode or rules refuse a write in, as a start outside any turn says it (`folderYesOf`). */
export const FOLDER_REFUSED_HERE = "this chat's mode or one of its rules refuses a write there";

/**
 * The person's yes for a thread's folder where no turn runs to ask it (`filament threads start`, http/admin/sessions.js
 * POST /sessions/:id/threads), judged as `folderAskOf` judges the tool's in a turn: the chat's mode and rules as they
 * stand (`ThreadDeps.judge`, `mode`) run it unasked or refuse it, and where they ask, `yes` answers for the person (the
 * command line's --yes). Without it, `wanted` is told the folder, and the start is refused.
 * @param {ThreadDeps} deps @param {string} chain @param {any} input  the start's @param {boolean} yes
 * @param {(f: import("../threads.js").ThreadFolder) => void} wanted
 * @returns {NonNullable<import("../threads.js").ThreadCtx["folder"]>}
 */
export function folderYesOf(deps, chain, input, yes, wanted) {
  /** @param {{ name: string, input: any }[]} calls */
  const judgeNow = (calls) => deps.judge?.(chain, calls) ?? "refuse";
  return (f) => {
    const ask = folderAskOf(
      {
        judgeNow,
        modeNow: () => deps.mode?.(chain) ?? null,
        // The switch's own answer: run unasked, or refused.
        permit: async (calls) => {
          if (judgeNow(calls) === "refuse") throw new Error(FOLDER_REFUSED_HERE);
          return { asked: false };
        },
        askPerson: async () => {
          if (yes) return { outcome: "answered", answers: { permission: { chosen: ["allow"] } } };
          wanted(f);
          return null;
        },
      },
      input,
    );
    return /** @type {NonNullable<typeof ask>} */ (ask)(f);
  };
}

/** A start the runner refused, as the tool says it. @param {string} why */
const notStarted = (why) => `Not started: ${why}.`;

/**
 * Where a call of a chat stands, or null where it starts no threads.
 * @param {ThreadDeps | null | undefined} deps @param {string | null | undefined} chain @returns {ThreadAt | null}
 */
export function threadAtOf(deps, chain) {
  if (!deps || !chain || !deps.starts(chain)) return null;
  return {
    chain,
    start: (input, ctx) => deps.start(chain, input, ctx),
    on: () => deps.on(chain),
    asks: (input) => deps.asks?.(chain, input) ?? null,
    refusal: async (input) => {
      const why = (await deps.refusal?.(chain, input)) ?? null;
      return why ? notStarted(why) : null;
    },
  };
}

/**
 * What the person is asked before a project's first copy goes to another machine for a thread there, on the card of
 * the turn that starts it, as a sub-agent's is asked on its own card (subagents.js `askSend`): the machine, the project,
 * how many files and bytes go, which of them are in no commit here, and what stays here and why.
 * @param {any} input  the call's @param {import("./remote-agents.js").SendAsk} o
 */
export function threadSendWords(input, o) {
  const title = String(input?.title ?? "").replace(/\s+/g, " ").trim().slice(0, THREAD_LIMITS.title);
  const size = o.bytes >= 1024 ** 2 ? `${(o.bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(o.bytes / 1024))} KB`;
  const loose = o.untracked.length ? ` ${o.untracked.length} of them ${o.untracked.length === 1 ? "is" : "are"} in no commit here: ${o.untracked.slice(0, 6).join(", ")}${o.untracked.length > 6 ? `, and ${o.untracked.length - 6} more` : ""}.` : "";
  const held = o.left.length ? ` What stays here: ${o.left.slice(0, 6).map((l) => `${l.path} (${l.why})`).join("; ")}${o.left.length > 6 ? `; and ${o.left.length - 6} more` : ""}.` : "";
  return `Send a copy of ${o.project} to ${o.machine} for ${title ? `the thread “${title}”` : "a thread"} to work in? ${o.files} files, ${size} as a bundle.${loose}${held} ${o.selection ? "Only the listed repositories go. Filament asks again for new untracked files or exclusions." : "Asked once for this project and machine: later starts send what changed."} Answer /allow to send it, or say what to do instead.`;
}

/**
 * The person's yes for a project's first copy to another machine (app/threads.js `ThreadCtx.send`), asked on a card of
 * the turn that starts the thread (`ask`: the loop's card in place, a coding agent's turn's card): their press of Allow
 * alone sends it; their words, a stop or no answer send nothing.
 * @param {(form: import("../../adapters/agents/asks.js").AskForm) => Promise<import("../../adapters/agents/asks.js").AskAnswer | null>} ask
 * @param {any} input  the call's
 * @returns {(o: import("./remote-agents.js").SendAsk) => Promise<boolean>}
 */
export const sendAskOf = (ask, input) => async (o) => {
  const answer = await ask(fromJudged({ agent: "", tool: SEND_COPY, words: threadSendWords(input, o) }));
  const said = answer?.outcome === "answered" ? answer.answers?.permission : null;
  return Array.isArray(said?.chosen) && said.chosen[0] === "allow";
};

/**
 * What a coding agent's turn gives a start (app/threads.js `ThreadCtx`): the person's yes for a folder that is not the
 * chat's own, asked on the turn's card (`folderAskOf`), the mode the turn runs in now, the person's yes for a project's
 * first copy to another machine, asked on that card too (`sendAskOf`), and the turn's stop.
 * @param {Pick<import("../../core/ports.js").AgentToolCtx, "permit" | "judgeNow" | "modeNow" | "askPerson" | "signal">} turn
 * @param {any} input  the call's
 * @returns {import("../threads.js").ThreadCtx}
 */
export const threadCtxOf = (turn, input) => {
  const { askPerson } = turn;
  return {
    folder: folderAskOf(turn, input),
    mode: turn.modeNow ?? null,
    send: askPerson ? sendAskOf((form) => askPerson(form, { signal: turn.signal ?? null }), input) : null,
    signal: turn.signal ?? null,
  };
};

/** @param {string} error @returns {{ ok: false, error: string }} */
const no = (error) => ({ ok: false, error });

/** Why a thread shares this chat's files, as its answer says it (`ThreadStarted.shares`). @param {string} why */
const sharesWords = (why) => (why === "named" ? "as you named this folder" : why === "reads" ? "as it may only read" : `as ${why}`);

/**
 * Where a thread started, as its answer says it, from what happened: a folder that became a project — on the person's
 * yes, or unasked where the chat's mode runs it —, another folder the person allowed, else the folder alone; then its
 * own branch, or why it shares this chat's files. The page reads the same words back (render.js `threadRow`).
 * @param {import("../threads.js").ThreadStarted} t
 */
const whereWords = (t) =>
  ` in ${t.folder}${t.made ? (t.asked ? ", a new project the person allowed" : ", a new project made unasked as this chat's mode lets it") : t.asked ? ", which the person allowed" : ""}` +
  (t.branch ? `, on its own branch ${t.branch} made from this folder's last commit` : t.shares ? `, sharing this chat's files ${sharesWords(t.shares)}` : "");

/**
 * Where a thread on another machine started, as its answer says it: the machine, the mode it runs in there (where that
 * machine's grants hold it below this chat's, said so), its folder there (a copy of this chat's folder, sent on the
 * person's yes or as one sent before, and the branch here its work comes back onto, or that it stays there), and what
 * of this chat's settings stays here.
 * @param {import("../threads.js").ThreadStarted} t @param {NonNullable<import("../threads.js").ThreadStarted["machine"]>} m
 */
const thereWords = (t, m) => {
  const mode = m.mode ? `, in ${m.mode} mode there${m.sent && m.sent !== m.mode ? ` (it lets this Filament's agents run no further than that, where this chat runs in ${m.sent})` : ""}` : ", in the mode that machine sets its chats";
  const back = t.branch ? `, its work coming back onto the branch ${t.branch} here as each of its turns there ends` : ", what it changes staying there";
  const folder = m.copy ? `, in a copy of this chat's folder there (${t.folder})${t.asked ? ", which the person allowed" : ""}${back}` : `, in ${t.folder} there`;
  const counts = [m.stays.allows, m.stays.folders];
  const stays = [m.stays.allows ? `${m.stays.allows} allow rule${m.stays.allows === 1 ? "" : "s"}` : "", m.stays.folders ? `${m.stays.folders} added folder${m.stays.folders === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  const one = counts.filter(Boolean).length === 1 && counts.includes(1);
  return ` on ${m.name}${mode}${folder}${stays ? `; this chat's ${stays} ${one ? "stays" : "stay"} here, as that machine judges its own` : ""}`;
};

/**
 * A thread started, as the tool's answer and `filament threads start` say it: its title and chat, the model it runs on
 * and how hard it thinks, and where it works. @param {import("../threads.js").ThreadStarted} t
 */
export const startedWords = (t) => `Started the thread "${t.title}" (${t.id})${t.meta ? ` as ${t.meta.name} (@${t.meta.tag})` : ""} on ${t.model}${t.effort ? ` at ${t.effort} effort` : ""}${t.machine ? thereWords(t, t.machine) : whereWords(t)}`;

/** What comes back from a thread by itself, as its starter is told. @param {import("../threads.js").ThreadStarted} t */
const backWords = (t) => (t.notify ? "Its first finished reply comes back to you as a letter." : "Nothing comes back by itself: it writes you when its brief says to.");

/**
 * A thread started for a chat from Filament's command line (`filament threads start`, http/admin/sessions.js POST
 * /sessions/:id/threads), as that chat's agent is told once — at its next step where a turn of it runs, else with its
 * next turn, waking nothing (subagents.js `notice`): no call of its own started it, so no answer of its tool said it.
 * The server cannot tell the person's terminal from an agent's shell, so it says where the start came from, not who; and
 * what it says of the thread inside its notice — its title that shell's, its folder another machine's — closes it not, nor
 * opens another (core/notices.js `inNotice`).
 * @param {import("../threads.js").ThreadStarted} t
 */
export const startedForLead = (t) =>
  `[Filament: a thread of this chat was started from Filament's command line (\`filament threads start\`), not with your thread tool. ${inNotice(startedWords(t))}: it reads its brief now. Write it with Filament's envelope tool, to: "${t.id}". ${backWords(t)}]`;

/**
 * One call of the tool, its answer in words, or its refusal; the runner's refusals in their own words.
 * @param {any} input @param {ThreadAt} at @param {import("../threads.js").ThreadCtx} [ctx]
 * @returns {Promise<{ ok: true, text: string, started: import("../threads.js").ThreadStarted } | { ok: false, error: string }>}
 */
export async function threadCall(input, at, ctx = {}) {
  if (at.on && !at.on()) return no(THREAD_SWITCHED_OFF);
  try {
    const t = await at.start(
      { title: input?.title, as: input?.as, brief: input?.brief, model: input?.model, provider: input?.provider, effort: input?.effort, folder: input?.folder, notify: input?.notify === true, machine: input?.machine },
      ctx,
    );
    return {
      ok: true,
      text: `${startedWords(t)}: it reads your brief now. Write it with Filament's envelope tool, to: "${t.id}". ${backWords(t)} Go on with your work.`,
      started: t,
    };
  } catch (/** @type {any} */ e) {
    if (Number.isInteger(e?.status)) return no(notStarted(e.message));
    throw e;
  }
}

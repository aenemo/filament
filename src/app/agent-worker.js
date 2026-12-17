// @ts-check
// A coding agent serving a sub-agent's run (HarnessV3-ACP AC6-1, AC6-2): the registry launched the request and says
// what the run is (`hostOf`), and the agent path serves it as the loop's host mode does. Here: the words that tell the
// agent its part — through its standing context channel, since the agent keeps its own system prompt — the words a
// message to it goes in, the asker that puts a permission the session's switch asks about to the developer on the
// timeline of the chat that launched it, and how its turn ended in the registry's words.
import { FILAMENT } from "./agent/loop.js";
import { AGENT_HEAD, FILAMENT_HEAD, STEERING_HEAD, relayedWords } from "../core/relay-words.js";
import { PROMPT } from "./agent/prompt.js";
import { unansweredAs, unattendedAsk } from "./agent/tools.js";
import { ALWAYS_REASON, cardHandedOver, nobodyAnswer } from "../adapters/agents/asks.js";
import { LATE_OBJECTION } from "../core/refusal-words.js";
import { unansweredWhy } from "../core/card-wait.js";
import { clip } from "../core/text.js";
import { addressWords } from "../core/notices.js";
import { WATCHER, guideBlock } from "../core/watchers.js";
import { cardSkillsText } from "./agent/card-skills.js";

/** The standing block that says the agent's part: it never leaves its session. */
export const ROLE_BLOCK = "role";
/**
 * Whose word a note is when Filament itself speaks to a sub-agent's agent — why a call of its was refused, a card nobody
 * answered — and its head: the loop's own, so a sub-agent hears it alike in either seat.
 */
export const SHIM = FILAMENT;
export const SHIM_HEAD = FILAMENT_HEAD;

/**
 * @typedef {{ id: string, card: { tag: string, name: string, thinks: string, asked?: boolean, toolsOff?: string[] }, skills?: import("./agent/card-skills.js").CardSkills | null, readOnly: boolean, asks: boolean,
 *   task: { id: string, review: boolean } | null, self?: boolean, may?: string }} WorkerHost
 *   what the agent path reads of `hostOf`: the card the run is, and whether Filament says for it that it only reads;
 *   `self`: it started by itself, so nobody is asked for it (HarnessV4_Tasks E15, AG-262); `card.skills`, the skills
 *   its card carries as read at its launch
 */

/**
 * The agent's part, in the loop's own words for a sub-agent's run: who launched it and for what, how its
 * permissions go, what to do with nobody to ask, and how to report — a graph task's with the report tool. Its card's
 * own words follow its role (HarnessV4_Tasks E15): one asked by its tag reads who it answers as, and ends with its
 * answer (OA1). The words
 * that teach the loop's model to use its hands are left out: the agent has its own. The skills its card carries end it
 * (agent/card-skills.js): an On demand one named to load with Filament's skill tool where its session has that tool
 * (`skillTool`), whole where it has not.
 * @param {WorkerHost} host @param {{ skillTool?: boolean }} [o] @returns {string}
 */
export function workerWords(host, { skillTool = false } = {}) {
  const asked = host.card.asked ? host.card : null;
  const report = host.task?.review ? PROMPT.reviewReport : host.task ? PROMPT.taskReport : asked ? PROMPT.cardAnswer : PROMPT.subagentReport;
  const lines = [
    "These are Filament's instructions for this session, not background.",
    PROMPT.subagentRole,
    !asked && host.card.thinks,
    host.readOnly && PROMPT.subagentReadOnly,
    // One that may only read is told what runs, whatever its card says: its agent hears no reason for a refusal.
    host.may === "read" && PROMPT.subagentReadsRun,
    !!asked && `You answer as ${asked.name}. ${PROMPT.cardAsked}`,
    !!asked && asked.thinks,
    host.asks ? PROMPT.attendedPermission : PROMPT.subagentPermission,
    PROMPT.subagentAmbiguity,
    PROMPT.subagentCareAsk,
    report,
  ];
  const skills = cardSkillsText(host.skills, { name: host.card.name, tool: skillTool, coder: true });
  return `<filament-context kind="${ROLE_BLOCK}">\n${lines.filter(Boolean).join("\n")}${skills ? `\n\n${skills}` : ""}\n</filament-context>`;
}

/**
 * A message to the agent while it works, in the words the loop's worker reads one in: whose it is — the agent's that
 * launched it, or the developer's — relayed by Filament, as its part told it to expect. A
 * watcher's guidance is none of them: its own heading, and how to weigh it (core/watchers.js `guideBlock`). The
 * developer's objection (a veto) is marked as the loop marks one that came after its reply (TE-02).
 * @param {{ text: string, from: string, kind?: string, title?: string }} m
 */
export const workerNote = (m) => m.from === WATCHER ? guideBlock(m.title, [m.text]) : relayedWords(m.from === "agent" ? AGENT_HEAD : m.from === SHIM ? SHIM_HEAD : STEERING_HEAD, [`${m.kind === "veto" ? `${LATE_OBJECTION} ` : ""}${m.text}`]);

/**
 * A permission's answer: Allow, or Deny with words the agent reads — and, where nobody was asked, why (`reason`),
 * which the record and the call's row say in the person's place; `told`, where the asker told the agent its words.
 * @param {string} [words] @param {string} [reason] @param {boolean} [told]
 */
const permission = (words, reason, told = false) => ({ outcome: /** @type {const} */ ("answered"), answers: { permission: words == null ? { chosen: ["allow"] } : { chosen: ["deny"], words } }, ...(reason ? { reason } : {}), ...(told ? { told: /** @type {const} */ (true) } : {}) });
/**
 * Why a permission the mode asks about is refused with nobody asked: a sub-agent somebody launched, one that started by
 * itself.
 * @type {Readonly<Record<import("./agent/tools.js").Unanswered, string>>}
 */
export const NOBODY_TO_ASK = Object.freeze({
  subagent: "a sub-agent has nobody to ask",
  self: "it started by itself, and nobody is asked for it",
});

/**
 * How a sub-agent's agent asks (HarnessV3-ACP AC6-1). A permission the session's switch asks about waits for the
 * developer as a loop sub-agent's call does — on the launching chat's timeline, answered there, the switch's move
 * judging it again — where the session's page can answer (`asks`: a sub-agent the developer launched themselves);
 * elsewhere, for a sub-agent the session's agent launched and for one that started by itself, it is refused in the
 * loop's words. Anything else it asks has nobody to answer it mid-task: a question is skipped, a link declined. The agent hears a no as a reject
 * alone, so the developer's words with one are told (`tell`), for the turn to say to it at its next step: where the agent hears no more than a reject (a
 * pre-tool hook that holds the ask carries them itself: the form's `hears`, k2).
 * @param {{ ask: (id: string, q: import("./agent/loop.js").AskedCall, o?: { signal?: AbortSignal | null }) => Promise<import("./agent/loop.js").AskAnswer | null> }} registry
 * @param {WorkerHost} host
 * @param {((words: string, from: string) => void) | null} [tell]
 * @returns {import("../adapters/agents/turn-bridge.js").Asker}
 */
export function workerAsker(registry, host, tell = null) {
  return async (form, _id, signal) => {
    const j = form.judged;
    if (!j) return nobodyAnswer(form) ?? { outcome: "cancelled" };
    if (!host.asks) {
      const who = unansweredAs(host);
      return permission(unattendedAsk(j.tool, null, who), NOBODY_TO_ASK[who]);
    }
    // What it would do, on one line as the loop's worker shows a call: the command, or the files it changes.
    const what = j.command || [...j.changes.map((c) => c.file), ...(j.changesLeft ? [`${j.changesLeft} more`] : [])].join(", ");
    // One its agent offers only to always allow says so where it is drawn: a yes keeps that grant in the agent.
    const reason = [j.reason, j.always ? ALWAYS_REASON : ""].filter(Boolean).join("; ");
    const a = await registry.ask(host.id, { tool: j.tool, args: clip(what, 160), question: form.title, ...(j.command ? { command: j.command } : {}), ...(reason ? { reason } : {}), ...(j.offer ? { offer: j.offer } : {}), ...(j.always ? { always: /** @type {const} */ (true) } : {}) }, { signal });
    if (!a) return null;
    /** Its agent hears no more than a reject: no hook held the card, or the hook handed it on as it waited. */
    const deaf = !j.hears || cardHandedOver(form);
    /** The no's words go into its turn as a note (`tell`), so the answer says they are told. */
    const told = deaf && !!tell;
    // Nobody answered its card in its wait (core/card-wait.js): Filament said no for the person.
    const lapsed = Number(a.lapsed) || 0;
    if (a.by === "filament" && lapsed > 0) {
      if (told) tell?.(a.text, SHIM);
      return { ...permission(a.text, unansweredWhy(lapsed), told), lapsed };
    }
    if (a.modeSwitch) return { outcome: "switched" };
    if (a.allow === true) return permission();
    // Its no names the command as a call's preview cuts it, or each file whole, then how many more.
    const refused = j.command ? clip(j.command, 160) : [...j.changes.map((c) => addressWords(c.file)), ...(j.changesLeft ? [`${j.changesLeft} more`] : [])].join(", ");
    if (told) tell?.(deniedWords(j.tool, refused, a.text), "developer");
    return permission(a.text, undefined, told);
  };
}

/**
 * What a worker's agent is told of a no to a call it asked permission for, whose words it would not hear otherwise.
 * @param {string} tool @param {string} what  the command, as a call's preview says it, or the files it changes, each whole
 * @param {string} words
 */
export const deniedWords = (tool, what, words) =>
  `The developer said no to your ${tool} call${what ? ` (${what})` : ""}, so it was not run: ${words}`;

/**
 * How a sub-agent's agent turn ended, in the registry's words (`HostFinish`): stopped by whoever stopped it, cut by a
 * hang-up, failed, or done — a turn its agent ended for its own budget (`max_tokens`, `max_turn_requests`) is
 * budget-stopped, one it refused or cancelled by itself failed — unless it cancelled it at a call kept from running
 * (`keptEnd`: Grok Build's way), which is done, as a turn whose agent read the no and ended is.
 * @param {{ stopped: boolean, hungUp: boolean, stopReason: string | null, keptEnd?: boolean }} o
 * @returns {"done" | "stopped" | "aborted" | "failed" | "budget-stopped"}
 */
export function workerStatus({ stopped, hungUp, stopReason, keptEnd = false }) {
  if (stopped) return "stopped";
  if (hungUp) return "aborted";
  if (keptEnd) return "done";
  if (stopReason === "refusal" || stopReason === "cancelled") return "failed";
  if (stopReason === "max_tokens" || stopReason === "max_turn_requests") return "budget-stopped";
  return "done";
}

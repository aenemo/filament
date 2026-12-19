// @ts-check
// The question a switch asks before its first message (HarnessV4_Tasks A7). The chat's last turn ran on another
// upstream — another account of the same coding agent, or another model — so this message starts the agent's fresh
// session from Filament's copy of the chat: the newest compaction's summary, then the turns since, in the form the
// person chooses on the card (`context.carry`'s forms). Back on an agent whose session of the chat is still up, it goes
// on in that session instead, handed the turns it missed in that form. It is asked every time: what the session will
// hold is the person's to see before it is sent. Where the account changed, on the same model or another, the card
// recommends as for any switch (the owner's of 12-19); the agent's thinking stays behind, which Filament never keeps.
// A switch into a model Filament calls — from a coding agent, or from another model — asks too (`loop`; the owner's of
// 11-08): its instructions and tools are built for the model now, and it reads the conversation from Filament's copy.
// Where the model that answered last can write a summary first (`handoff`), the card offers it: from its cache while it
// is warm, for the new one to start from — only where that summary would leave the chat smaller (the owner's of 11-09).
// The side model (`context.compaction.model`, else memory's) can write one too, from Filament's copy (`side`): the way
// on where the login that answered last can write none, its plan's limit reached (the owner's of 11-27). Into the loop,
// Filament can fold its copy first too, with no model call (`fold`, the owner's of 12-07).
import { CARRY_FORMS } from "../../services/session-settings.js";
import { FORMS_FULLEST, switchPick, switchWay, transferTokens } from "../../core/card-picks.js";
import { CARRY_WORDS, nameIn } from "../../core/context-words.js";

/**
 * What can be written before the chat moves on, the head Filament's copy starts from: by the model that answered last,
 * Filament's summary by the loop's model (`summary`) or written by a coding agent in the session it holds (`self`); or
 * Filament's summary of its copy by the side model (`side`). `by` its name, `cache` its cache's clock as the message
 * was sent (null where nothing says, and for the side model, which reads the copy afresh). `holds`: a coding agent's
 * session that holds what the copy's pointer left out (`SwitchQuestion.sealed`), whose summary stands for those turns
 * too — every other way leaves them sealed (the lead's reply to lt_bdb559f7).
 * @typedef {{ way: "summary" | "self" | "side", by: string,
 *   cache: { state: "warm" | "cold" | "none", idleMs: number, ttlMs: number, leftMs: number } | null, holds?: true }} Handoff
 */

/**
 * The instant fold a switch into Filament's loop can make first: Filament's copy folded, every turn to your words, one
 * line per tool call and the reply, with no model call. `after` what the copy weighs then, `now` what it weighs as it
 * stands, on the same measure, `turns` how many it folds; `instant`, what it leaves of the earlier turns is within the
 * instant line (`context.compaction.instantTokens`), the one fold Filament chooses for the person.
 * @typedef {{ after: number, turns: number, now: number, instant: boolean }} FoldFirst
 */

/**
 * Into a coding agent, the Folded form weighed against the instant line (the lead's X12 B1): `after` what the copy
 * weighs in it; `instant`, what its earlier turns weigh is within the line — the fresh session carries its form with
 * no model call.
 * @typedef {{ after: number, instant: boolean }} AgentFold
 */

/**
 * One side of the switch: the upstream, its name as the page says it, and the model it was sent (the turn's facts'
 * `model`; for the side switched to, the name its route renders).
 * @typedef {{ upstream: string, name: string, model: string | null }} SwitchSide
 */

/**
 * The question. `account`: both sides are logins of the same agent (`agentKey`); `sameModel`: and the model sent is
 * the same. `resumes`: the side switched to still has its session of the chat, and goes on in it. `compacted`: a
 * compaction stands, so the copy starts from its summary. `suggested`: the form the card chooses first, and the turn's
 * own where the message goes without the card (Send as it is); `session`: the session's choice (`context.carry`).
 * `window`/`usable`: the window of the side switched to and the session's line in it; `own`: what that agent's own
 * prompt and tools take, as a turn of it measured last — the card weighs each form with it. `handoff`: what the model
 * that answered last can write first, or null — none where its summary would leave the chat no smaller; `side`: what
 * the side model can write first, from Filament's copy, or null, on the same terms; `fold`: into the loop, the instant
 * fold Filament can make first, or null where it would leave the chat no smaller; into a coding agent, its Folded form
 * weighed against the instant line (`AgentFold`). `small`: the turns past the copy's head weigh, whole, within the instant
 * line: they go as they stand (core/card-picks.js `switchPick`) — into a coding agent, only where no layer chose the
 * chat's form (`context.carry`), which is then its form.
 * `loop`: the side switched to is a model Filament calls, which reads the copy as composed — no form to choose —,
 * `held` what that weighs, `fromAgent` where a coding agent answered last, `answeredBefore` where the model switched to
 * answered an earlier turn of the chat (what it cached then may still be warm); asked only where a handoff, the side
 * model's summary or the instant fold can be made first, `suggested` is then the way core/card-picks.js `switchPick`
 * takes. `handed`: from a coding
 * agent, what the handover will carry (`handedOf`), read from the handover itself. `range`: where the copy starts at a
 * coding agent's own compaction, in words (the lead's X12 D4; core/pointer.js `ownRangeWords`). `sealed`: where the copy
 * starts at a pointer, what it left out, which stays sealed in the session of the agent that compacted it unless that
 * session writes the summary first (`handoff.holds`), in words (core/pointer.js `sealedWords`).
 * @typedef {{ from: SwitchSide, to: SwitchSide, account: boolean, sameModel: boolean, resumes: boolean, compacted: boolean, pointer?: boolean, range?: string, sealed?: string,
 *   suggested: string, session: string, window: number | null, usable: number | null, own: number | null,
 *   handoff?: Handoff | null, side?: Handoff | null, fold?: FoldFirst | AgentFold | null, small?: boolean, loop?: boolean, fromAgent?: boolean, answeredBefore?: boolean, held?: number | null, handed?: Handed[] }} SwitchQuestion
 */

/**
 * A part of what the model the chat moves to is handed (sessions/reattach.js `handoverFor`).
 * @typedef {"files" | "plan" | "graph" | "open" | "letters" | "skills"} Handed
 */

/** Each part in the card's words, in the handover's order. @type {Record<Handed, string>} */
const HANDED_WORDS = {
  files: "the files the work used most recently",
  plan: "the plan",
  graph: "the task graph",
  open: "what is still open",
  letters: "the letters opened before the move",
  skills: "the names of the skills loaded before the move",
};

/**
 * What a handover carries (`handoverFor`'s), part by part: the card says that, and nothing it does not (the bug hunt of
 * 11-09: it said the plan, the task graph and what is still open whatever the handover held, and never its files or skills).
 * @param {{ files: readonly unknown[], plan: boolean, graph: boolean, open: number, letters: number, skills: number }} h
 * @returns {Handed[]}
 */
export const handedOf = (h) => {
  /** @type {[Handed, unknown][]} */
  const parts = [["files", h.files.length], ["plan", h.plan], ["graph", h.graph], ["open", h.open], ["letters", h.letters], ["skills", h.skills]];
  return parts.filter(([, on]) => !!on).map(([part]) => part);
};

/**
 * What a handover carries in the words of its turn's record: each part `handedOf` names, with how many where it counts
 * them (the bug hunt of 11-09: a handover with no file, plan, task graph or open line was "the skills loaded", letters
 * alone among them).
 * @param {Parameters<typeof handedOf>[0]} h
 */
export const handedNote = (h) => {
  const many = (/** @type {number} */ n, /** @type {string} */ what) => `${n} ${what}${n === 1 ? "" : "s"}`;
  /** @type {Record<Handed, string>} */
  const said = { files: many(h.files.length, "file"), plan: "the plan", graph: "the task graph", open: `${h.open} open`, letters: many(h.letters, "letter"), skills: many(h.skills, "skill") };
  return handedOf(h).map((p) => said[p]).join(", ");
};

/** A side with its model, where its name does not say it already. @param {SwitchSide} s */
const withModel = (s) => (s.model && s.model !== s.name ? `${s.name} on ${s.model}` : s.name);

/**
 * The question in words: what the refusal says, and what the card opens with — the switch, then what happens now.
 * @param {SwitchQuestion} q
 */
export function switchWords(q) {
  const to = q.to.name;
  const copy = q.pointer
    ? "every turn since its agent compacted its own context, which handed no summary over"
    : q.compacted ? "the summary of the newest compaction, then every turn since" : "every turn so far";
  // Where the copy starts at an agent's own compaction, the turns it holds (the lead's X12 D4), a sentence of its own —
  // or, where the move leaves them sealed in that agent's session, the words that say so in its place.
  const range = q.range && !q.sealed ? ` Filament's copy holds ${q.range}.` : "";
  const h = q.handoff;
  const s = q.side;
  // What the pointer left out (the lead's reply to lt_bdb559f7): the session that holds it writes it first, else the
  // move carries the pointer — said once.
  const sealed = q.sealed ? `${to} reads only the turns since: ${q.sealed}.` : "";
  const carried = sealed && !h?.holds ? ` ${sealed}` : "";
  const handoff = (h ? ` ${h.by} can write a summary of it first${h.holds ? ", the turns only its session holds among them" : h.cache?.state === "warm" ? ", from its cache while it is still warm" : ""}, for ${to} to start from.${h.holds && sealed ? ` Without it, ${sealed}` : ""}` : "")
    + (s ? h ? ` Or ${s.by}, the side model, can write it from Filament's copy.` : ` ${s.by}, the side model, can write a summary of it first from Filament's copy, for ${to} to start from.` : "")
    // Into a coding agent the fold is a form its fresh session carries (`AgentFold`), listed with the others.
    + (q.loop && q.fold ? h || s ? ` Or Filament can fold its copy first, every tool call to one line, with no model call.` : ` Filament can fold its copy first, every tool call to one line, with no model call, for ${to} to start from.` : "");
  if (q.loop) {
    // Filament's loop builds its instructions and tools for the model; a model it calls without its loop takes none, and
    // a coding agent's calls reach it with their results, in whatever form its request carries them.
    const loop = q.to.upstream === "agent-loop";
    const parts = (q.handed || []).map((p) => HANDED_WORDS[p]);
    const handed = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join("");
    const reads = q.fromAgent
      ? `it reads the conversation from Filament's copy: ${copy}, ${loop ? `${q.from.name}'s tool calls in its own tools` : `${q.from.name}'s tool calls with their results`}${handed ? `, and is handed ${handed}` : ""}. ${q.from.name}'s thinking stays behind.`
      : `it reads the conversation from Filament's copy as it stands: ${copy}, every call with its result.`;
    const cached = q.answeredBefore ? "" : ` Nothing of the chat is cached on ${to} yet.`;
    return `You switched to ${withModel(q.to)} from ${withModel(q.from)}. ${loop ? `Its instructions and tools are built for it now, and ${reads}` : reads.replace(/^./, (c) => c.toUpperCase())}${range}${carried}${cached}${handoff}`;
  }
  const what = q.account
    ? q.sameModel
      ? `You switched accounts: ${to} takes over from ${q.from.name}, on the same model${q.to.model ? ` (${q.to.model})` : ""}.`
      : `You switched accounts and models: ${withModel(q.to)} takes over from ${withModel(q.from)}.`
    : `You switched to ${withModel(q.to)} from ${withModel(q.from)}.`;
  const form = "in the form you choose below";
  if (q.resumes) return `${what} ${to} still has its own session of this chat from before: it goes on in it now, and Filament hands it the turns it missed from its own copy, ${form}.${range}${carried}${handoff}`;
  return `${what} It starts a new session of this chat now, and Filament hands it the conversation from its own copy: ${copy}, ${form}.${range}${carried} The agent's thinking stays behind, and nothing of the chat is cached on ${q.account ? "this account" : to} yet.${handoff}`;
}

/**
 * What a switch the person has not answered yet weighs while the turn it waits on runs (the owner's of 12-05: "i should
 * be able to switch models and efforts in a running turn"; GET …/switch/weights, the card's figures): the running turn
 * counted as finished where it stands, a call still running answered by a line that says so, and `movedLine` at its end.
 * `held`: what the turn's next request would hold, on the side it runs on now (the loop's weighed at its newest round,
 * a coding agent's as it said it last), whatever the change; `window` and `usable`: the window of the side switched to
 * and the line in it; `fits`: on the same engine, where the turn goes on in its own context, `held` under that line;
 * null for a move to another engine, whose next turn reads the chat's copy instead. `writer`: another model of the
 * loop's that the turn does not fit, who writes the summary at its line first. `question`: a move to another engine, the
 * question its next turn's start asks of the copy, its own `held` what that side would read: into a coding agent, the
 * question the send asks; into Filament's loop, given whether or not a summary can be written first (`handoff`,
 * `side`), where the send asks only if one can: the running turn's card asks either way, its step or next the person's
 * to say. `forms`: each form a fresh agent session carries, weighed with the running turn in it (null where the agent
 * goes on in its session).
 * @typedef {{ id: string, kind: "effort" | "model" | "engine", cache: string, running: boolean, held: number | null,
 *   window: number | null, usable: number | null, fits: boolean | null, writer: Handoff | null,
 *   question: SwitchQuestion | null, forms: Record<string, { tokens: number, fixed: number, whole: number }> | null }} SwitchWeights
 */

/**
 * The words a turn ends on where the chat moved to another engine while it ran: its next turn goes on there from this
 * point. A turn's closing note, as a stop's and the window's are: in parentheses, where Filament's lines to an agent
 * are in brackets. @param {string} to the name of the side switched to, as the page says it
 */
export const movedLine = (to) => `(Filament: the chat moved to ${to} here, while this turn ran: ${to} goes on from this point in the next turn.)`;

/**
 * The message of the turn Filament starts on the side the chat moved to while a turn ran (`by: "switch"`): where it
 * came from, and that it goes on from where that turn ended. @param {string} from @param {string} to  each side as the
 * page names it
 */
export const movedOnLine = (from, to) =>
  `[Filament: the person moved this chat to you (${to}) from ${from} while ${from}'s turn ran. That turn ended at its last step, where the conversation above ends: go on from there with what the person asked.]`;

/**
 * What a coding agent is told of a change of the chat's model or effort its running turn follows in the same session
 * (app/acp-turn.js `followSwitch`): what moved (core/switch-kind.js `switchWords`), with the next prompt's words; or,
 * where Filament interrupted its turn after its last step to follow it (`interrupted`), in their place: nothing it did
 * is undone, and the turn goes on from there. `moved` null: the change was not taken after all, and the interrupted
 * turn goes on as it was.
 * @param {string | null} moved @param {boolean} interrupted
 */
export const switchedInTurnLine = (moved, interrupted) =>
  !interrupted
    ? `[Filament: the person switched ${moved} while your turn ran: you run on it from here.]`
    : moved
      ? `[Filament: the person switched ${moved} while your turn ran. Filament interrupted your turn after your last step to make the switch, and nothing of it is undone: go on with the task from where you left off.]`
      : "[Filament: Filament interrupted your turn after your last step, and nothing of it is undone: go on with the task from where you left off.]";

/**
 * What a move into Filament's loop carries, as its switch's card offers it (`SwitchQuestion` with `loop`): the chat's
 * copy as composed for the loop (`send`), a summary written first, by the side the turn ran on from what it holds
 * (`handoff`) or by the session's side model (`side`), or the copy folded first, with no model call (`fold`). A move
 * into a coding agent carries AGENT_CARRIES instead, whose own `fold` is a form its fresh session carries the chat in.
 */
export const LOOP_CARRIES = Object.freeze(["send", "handoff", "side", "fold"]);

/**
 * What a move into a coding agent carries, as its switch's card offers it (`SwitchQuestion` without `loop`): one of the
 * forms its fresh session carries the chat in (CARRY_FORMS), or a summary written first, by the side the turn ran on
 * (`handoff`) or by the session's side model (`side`), the fresh session then starting from it in the chat's own form.
 */
export const AGENT_CARRIES = Object.freeze([...CARRY_FORMS, "handoff", "side"]);

/**
 * How a turn makes room at its line (the lead's X12 B Q1, Q2): by the session's own method (`method`) until a summary
 * was attempted for its transfer, paid for or stopped; after that a message the person sends waits on the compaction
 * card (null), and a turn nobody attends (B7) makes it by fold, which calls no model.
 * @param {{ attempted: boolean, attended: boolean }} o
 * @returns {"method" | "fold" | null}
 */
export const lineRoomBy = ({ attempted, attended }) => (!attempted ? "method" : attended ? null : "fold");

/** A way a switch's carry, or a card's answer in its place, could not take, and why. @typedef {{ way: string, by: string, why: string }} Struck */

/**
 * What carried a switch, on the turn that starts the reader's session (`meta.carriedBy`, the lead's X12 B6): the way
 * taken, and each way struck before it, with why.
 * @typedef {{ way: string, struck: Struck[] }} CarriedBy
 */

/**
 * The way a `carryOn` answer took: the room made first, the form a coding agent's fresh session carries, or the copy
 * as it stands (`send`).
 * @param {{ made: string } | { sent: true } | { carry: string }} went
 */
export const wayOf = (went) => ("made" in went ? went.made : "carry" in went ? went.carry : "send");

/**
 * A way that makes room, as the record and the notes say it: the fold, or the summary of the writer the question names.
 * @param {string} way @param {any} q
 */
export const wayBy = (way, q) => (way === "fold" ? "Filament's instant fold" : `a summary by ${String((way === "handoff" ? q.handoff : q.side)?.by || "the side model")}`);

/**
 * The move a chat's next turn makes, said beside the meter between turns (the lead's X12 D2, D3; GET …/switch/next):
 * the sides (`from`, `to`; `loop` where `to` is a model Filament calls, named by its id), the way the one order takes
 * now (core/card-picks.js `switchPick`; `resume` where the side switched to goes on in its own session), the writer
 * where that way is a summary (`by`), and what the new session starts with (`starts`, an estimate; null where nothing
 * says it before it is made: a summary, or the turns a resumed session missed) in its window. `fromAgent`: a coding
 * agent answered last, so the meter's figure is its count.
 * @typedef {{ from: string, to: string, loop: boolean, fromAgent: boolean, way: string, by: string | null, starts: number | null,
 *   window: number | null, usable: number | null }} NextMove
 */

/**
 * The move the question `q` makes where nobody answers it (`switchPick`, as `carryOn` takes it first). `forms`: what
 * each form a coding agent's fresh session carries weighs, its own prompt and tools aside (`q.own`).
 * @param {SwitchQuestion} q @param {Record<string, { tokens: number, fixed: number, whole: number }> | null} forms @param {boolean} fromAgent
 * @returns {NextMove}
 */
export function nextMoveOf(q, forms, fromAgent) {
  const way = q.resumes ? "resume" : switchPick(q, { forms: q.loop ? null : forms });
  const by = (way === "handoff" ? q.handoff : way === "side" ? q.side : null)?.by ?? null;
  const starts = way === "send" ? Number(q.held) || null
    : way === "fold" && q.loop ? Number(q.fold?.after) || null
    : FORMS_FULLEST.includes(way) ? transferTokens(forms?.[way], q.own) : null;
  return { from: q.from.name, to: q.to.name, loop: !!q.loop, fromAgent, way, by, starts, window: q.window, usable: q.usable };
}

/**
 * One order for what a chat carries into a reader's session where nobody is asked (the lead's X12 B, B6): the way the
 * switch's card recommends (core/card-picks.js `switchPick`, pressed as `switchWay` maps it), its room made first where
 * it makes room (`make`), struck where it could not be, and the next taken. Each struck way goes in `struck` and is said
 * in `chose`. Filament pays for at most one summary per transfer by itself (the lead's Q1): once one was paid for and
 * failed, or the person stopped one (Q2), no summary is a way any more. The fold goes where it fits, else the copy as it
 * stands or the smallest form, and room at the line is then the compaction card's to make, or a fold's where nobody
 * attends the turn. Ways already in `struck` are none from the start, and each way struck is none from then on.
 * → `{ made }` the way whose room was made; `{ sent: true }` the copy as it stands; `{ carry }` the form a coding agent's
 * fresh session carries; "stopped" where the person stopped one and `stops` (no turn goes on then); null where nobody
 * waits for the message any more.
 * @param {SwitchQuestion} q
 * @param {{ forms?: Record<string, { tokens: number, fixed: number, whole: number }> | null, noun: string, to: string, struck: Struck[], chose: string[],
 *   said: (words: string) => void, make: (way: "handoff" | "side" | "fold", q: any) => Promise<true | null | "stopped" | { why: string, paid: boolean }>, stops?: boolean }} o
 * @returns {Promise<{ made: string } | { sent: true } | { carry: string } | "stopped" | null>}
 */
export async function carryOn(q, { forms = null, noun, to, struck, chose, said, make, stops = false }) {
  /** @type {any} */
  let ask = q;
  for (const s of struck) ask = { ...ask, [s.way]: null };
  for (;;) {
    const way = switchWay(switchPick(ask, { forms }), ask);
    if (!("room" in way)) {
      said("send" in way ? `the ${noun} to ${to} went as the chat stands` : q.resumes ? `${to} goes on in its session, handed the turns it missed as ${nameIn(CARRY_WORDS, way.carry)}` : `${to}'s fresh session carries the chat as ${nameIn(CARRY_WORDS, way.carry)}`);
      return "send" in way ? { sent: true } : { carry: way.carry };
    }
    const room = way.room;
    const by = wayBy(room, ask);
    const made = await make(room, ask);
    if (made === true) {
      said(`the ${noun} to ${to} went from ${by}`);
      return { made: room };
    }
    if (made === null) return null;
    const stopped = made === "stopped";
    struck.push({ way: room, by, why: stopped ? "stopped" : made.why });
    chose.push(`asked: ${by} first ${stopped ? "was stopped" : `could not be made (${made.why})`}`);
    if (stopped && stops) return "stopped";
    if (stopped || made.paid) {
      const why = stopped ? "Stop was pressed on the way before it" : "a summary was already attempted for this switch";
      for (const other of /** @type {const} */ (["handoff", "side"])) {
        if (other === room || !ask[other]) continue;
        struck.push({ way: other, by: wayBy(other, ask), why });
        chose.push(`asked: ${wayBy(other, ask)} was not made: ${why}`);
      }
      ask = { ...ask, handoff: null, side: null };
    }
    ask = { ...ask, [room]: null };
  }
}

// @ts-check
// `/goal …`: the goal layer (WP-I), answered by Filament on a record of its own. Setting a goal spends ONE model call —
// the intake estimate the goal cannot skip — and proposes a slice; the goal becomes active only on `/goal accept`, and
// from then on the accepted slice rides every request of the session — said on the person's next message, at the end of
// the system prompt from the chat's next compaction on (brain.js `applyGoal`) — and Filament drives it round by round (core/goal-drive.js): the command's turn ends, and its first round starts. `/goal go` drives
// on, `/goal hold` holds it. It counts no money (the owner's of 11-05). Status, done and abandon are local.
import { answerWith, openCommandRecord } from "./answer.js";
import { plainModelProblem, parseAgentModel } from "../agent/turn.js";
import { leftOutOf } from "../pipeline/stages/situate.js";
import { sessionWindowFor } from "../../core/model-families.js";
import {
  ESTIMATE_PROMPT,
  goalBlockText,
  goalAdvice,
  goalPreview,
  goalRevision,
  goalWarning,
  rewriteGoal,
  goalDeliveryProblem,
  estimateUser,
  parseEstimateReply,
  newGoal,
  goalStatusText,
  leftOutWords,
  SIZE_CLASS_HINT,
} from "../../services/memory/goal.js";
import { DRIVE_MS, DRIVE_ROUNDS, driveFrom, driveOf, driveWords } from "../../core/goal-drive.js";

/** @typedef {import("../pipeline/context.js").RequestContext} RequestContext */
/** @typedef {import("../deps.js").AppDeps} AppDeps */
/** @typedef {import("./parse.js").GoalCommand} GoalCommand */

/** A drive's time in words (core/goal-drive.js `DRIVE_MS`). */
const DRIVE_TIME = `${DRIVE_MS / 3_600_000} hours`;

const USAGE = [
  "**/goal** — one objective for this session.",
  "- `/goal <text>` — save the original request and ask a model to estimate its size and suggest a slice. Nothing starts yet.",
  "- `/goal status` or `/goal` — review the full instructions, estimate and progress. If the estimate failed, write your own slice.",
  "- `/goal slice <text>` — edit the slice before or after accepting. This removes the suggested first step. A held goal stays held.",
  `- \`/goal accept\` — authorize only the proposed slice. The original requirements still apply. In a Filament chat, the agent works until it finishes, needs you, you stop it or write to it, or it reaches ${DRIVE_ROUNDS} rounds or ${DRIVE_TIME}. An outside client sends its own turns.`,
  "- `/goal hold` — pause after the current round. `/goal go` resumes with a fresh round and time allowance.",
  "- `/goal done` or `/goal abandon` — close the goal and keep it on the session record.",
  "",
  "If the instructions exceed the model's window, shorten the slice or choose a larger window. To replace the original request, close the goal and propose another.",
  "The round and time limits do not cap spending.",
].join("\n");

/**
 * The model the estimate runs on: the chat's own model when it is a plain routed model (the best one the route
 * allows), else memory's summarizer. The agent loop or a coding agent would run a whole turn for one sizing
 * question.
 * @param {any} cfg @param {string} model @param {AppDeps["destination"]} destination
 */
export function estimateModelFor(cfg, model, destination) {
  const name = String(model || "");
  if (!name || parseAgentModel(name)) return null;
  return plainModelProblem(cfg, name, destination) ? null : name;
}

/**
 * The goal as a card (Facade D4), from the same values the status text shows: the state, the words, the estimate's
 * four parts and its drive. The actions depend on the state — a proposed goal gets Accept; an active one, Hold or Go
 * on as it drives or halted, Done and Abandon — each a command any client can type. In a chat memory leaves out
 * (`leftOut`) only closing it works, so a proposed goal gets Abandon there.
 * @param {any} g  the goal as `goalFor` returns it, or null @param {{ leftOut?: boolean }} [o]
 */
export function goalCard(g, { leftOut = false } = {}) {
  if (!g) return null;
  const state = String(g.status || "proposed");
  const advice = goalAdvice(g);
  const revision = goalRevision(g);
  /** @type {any} */
  const card = {
    kind: "goal",
    v: 1,
    state,
    title: state === "proposed" ? "Goal proposed" : state === "active" ? "Goal active" : state === "done" ? "Goal done" : "Goal abandoned",
    text: g.text || "",
    ...(g.slice ? { slice: g.slice, instructions: goalBlockText(g) } : {}),
    ...(goalWarning(g) ? { notes: [goalWarning(g)] } : {}),
    ...(g.estimate
      ? {
          estimate: {
            sizeClass: g.estimate.sizeClass || null,
            achievableSlice: advice?.achievableSlice || null,
            assumptions: advice?.assumptions || [],
            firstStep: advice?.firstStep || null,
          },
        }
      : {}),
    ...(driveOf(g) ? { drive: driveWords(driveOf(g)) } : {}),
  };
  const actions = [];
  if (state === "proposed") actions.push(leftOut || !g.slice?.trim() ? { label: "Abandon", command: "/goal abandon" } : { label: "Accept", command: "/goal accept" });
  if (state === "active") {
    // A chat memory leaves out drives nothing: only closing it works there.
    const drive = leftOut ? null : driveOf(g);
    if (drive && drive.halted) actions.push({ label: "Go on", command: "/goal go" });
    else if (drive) actions.push({ label: "Hold", command: "/goal hold" });
    actions.push({ label: "Done", command: "/goal done" });
    actions.push({ label: "Abandon", command: "/goal abandon" });
  }
  if (actions.length) card.actions = actions.map(({ label, command }) => ({ label, command: `${command} @${revision}` }));
  return card;
}

/** The answers that are words, not the goal: they carry no card, so a page that draws the card never hides them. A
 *  refusal (an action that changed nothing — "already active", "no slice to accept") is words too, whatever its action. */
const WORDS_ONLY = new Set(["help", "unknown"]);
/** What a chat memory leaves out does with a goal its session has: reads it and closes it. */
const CLOSING = new Set(["show", "done", "abandon"]);

/**
 * @param {RequestContext} ctx
 * @param {AppDeps} deps
 * @param {GoalCommand & { raw: string, command: string }} cmd
 */
export async function answerGoalCommand(ctx, deps, cmd) {
  const { memory, config, destination, ops } = deps;
  const { body } = ctx;
  const sit = ctx.memory.sit;
  const rec = openCommandRecord(ctx, deps, { upstream: ctx.route.upstream, cwd: true });
  const chainId = sit ? memory.chainIdFor(sit) : null;
  // A chat memory leaves out — a harness chat, whose session situate found, or a client's — gets no goal: a goal rides
  // on memory's work, which stays out of it. One its session got before is still read and closed there, and only that
  // is offered. `out`: why memory leaves it out — the Memory setting that does, in its words, where one does; `missed`:
  // its read of the chat failed, which leaves out this message alone.
  const leftOut = !sit && !!memory.isOpen?.();
  const out = leftOut ? leftOutOf(ctx.memory) : false;
  const missed = out === true && !!ctx.memory.failed;
  const kept = leftOut && ctx.memory.session && memory.goalFor(ctx.memory.session.chain) ? ctx.memory.session.chain : null;
  const goalChain = chainId || kept;
  /** A chat Filament runs, whose turns it sends itself: its goal is driven (core/goal-drive.js). */
  const own = sit?.client === "harness";
  /** @type {string[]} */
  const changes = [`/goal ${cmd.action} answered by Filament`];
  let text;
  let card = null;
  let failed = false;
  let refused = false;
  /** An answer that changed nothing, in words: it carries no card (backlog 17). @param {string} t */
  const refuse = (t) => {
    refused = true;
    return t;
  };
  /** What the reply says that the card would not show — an estimate not made — as plain words (a card draws text, not markdown). @type {string[]} */
  const notes = [];
  /** @param {import("../../services/memory/goal.js").Goal} goal */
  const fit = (goal) => {
    const model = ctx.agent?.model || body.model;
    const window = sessionWindowFor(config(), model, sit?.settings?.model?.window).tokens;
    return goalDeliveryProblem(goal, window || memory.windowFor?.(model) || 0, model);
  };
  try {
    text = await reply();
  } catch (/** @type {any} */ e) {
    failed = true;
    text = `/goal failed: ${String(e?.message || e).slice(0, 200)}`;
    changes.push(`goal: failed (${String(e?.message || e).slice(0, 120)})`);
  }
  // The record names the session the command acts on, and it books nothing (a command's record never does, finish.js).
  // Its command turn is kept where its chat keeps turns (answer.js `commandSit`): where memory situated the chat, and in
  // a chat Filament composes that Memory settings leave out (situate's `kept`); an outside client's they leave out
  // gains none.
  rec.memory = { chain: goalChain || undefined, command: true, client: sit?.client, goal: cmd.action };
  try {
    if (!failed && !refused && !WORDS_ONLY.has(cmd.action)) card = goalCard(goalChain ? memory.goalFor(goalChain) : null, { leftOut });
    if (card && notes.length) card.notes = notes;
  } catch {}
  // The turn records why a rejected edit failed. Return its text and attachments to the originating draft too.
  if ((refused || failed) && (cmd.action === "set" || cmd.action === "slice")) ctx.res.setHeader("x-filament-goal-refused", "1");
  answerWith(ctx, deps, rec, text, { changes, local: true, card });
  return undefined;

  async function reply() {
    if (cmd.action === "help") return USAGE;
    if (cmd.action === "unknown" && cmd.arg === "accept")
      return refuse("Use `/goal accept` without arguments. Review the proposal with `/goal status` or use `/goal slice <text>` to change it.");
    if (cmd.action === "unknown") return `I did not understand \`${cmd.arg}\`.\n\n${USAGE}`;
    if (!goalChain || (!chainId && !CLOSING.has(cmd.action)))
      return refuse(
        out
          ? `${leftOutWords(out, missed)}, and a goal rides on memory's work: no goal is set ${missed ? "— send it again" : "here"}${kept ? `${missed ? ";" : " —"} the one its session has is read and closed here (\`/goal status\`, \`/goal done\`, \`/goal abandon\`)` : ""}.`
          : memory.archive
            ? "This chat has no session yet (Filament could not identify it), so there is nothing to set a goal on. Send a normal message first."
            : `No archive, so this chat has no session to set a goal on. ${memory.archiveWhy()}`,
      );
    const current = memory.goalFor(goalChain);
    const stale = () => refuse("The goal changed. Review it with `/goal status` before choosing again.");
    if ("revision" in cmd && (!current || cmd.revision !== goalRevision(current))) return stale();
    const save = (next) => memory.setGoal(goalChain, next, current);
    const open = current && (current.status === "proposed" || current.status === "active");
    if (cmd.action === "show") {
      if (!current) return refuse(`No goal in this session. \`/goal <text>\` proposes one; Filament sizes it first.\n\n${USAGE}`);
      return goalStatusText(current, { chainId: goalChain, leftOut: out, missed });
    }
    if (cmd.action === "set") {
      if (!cmd.text.trim()) return refuse(`\`/goal\` needs the goal's text.\n\n${USAGE}`);
      if (open)
        return refuse(`This session already has a ${current.status} goal: “${current.text}”. \`/goal done\` or \`/goal abandon\` closes it first; \`/goal status\` shows it.`);
      const proposal = newGoal(cmd.text, { now: memory.now() });
      if (!save(proposal)) return stale();
      const goal = { ...proposal };
      const cfg = config();
      const model = estimateModelFor(cfg, body.model, destination) || memory.modelFor?.({ chainId })?.model || null;
      let estimateErr = null;
      let tooLarge = "";
      try {
        const r = await memory.callModel({
          system: ESTIMATE_PROMPT,
          user: estimateUser(goal.text, sit?.project || null),
          purpose: "estimate",
          chainId,
          model,
          includeUsage: true,
          signal: ctx.pre?.signal,
        });
        const raw = typeof r === "string" ? r : r?.text || "";
        const parsed = parseEstimateReply(raw);
        if (!parsed) estimateErr = "the model's reply was not an estimate";
        else {
          goal.estimate = { ...parsed, at: memory.now(), model: model || "memory's model", requestId: typeof r === "object" && r ? r.requestId || null : null };
          goal.slice = parsed.achievableSlice;
          const problem = fit(goal);
          if (problem) {
            tooLarge = `The estimated slice and original request do not fit. ${problem}`;
            goal.estimate = null;
            goal.slice = "";
          }
        }
      } catch (/** @type {any} */ e) {
        estimateErr = e?.code === "GOAL_ESTIMATE_SIZE" ? e.message : String(e?.message || e).slice(0, 160);
      }
      if (!memory.setGoal(goalChain, goal, proposal)) return stale();
      changes.push(goal.estimate ? `goal: proposed and sized ${goal.estimate.sizeClass} (one estimate call)` : tooLarge ? "goal: proposed without the oversized slice" : `goal: proposed; the estimate failed (${estimateErr})`);
      try {
        ops.record("archive", `goal proposed in session ${chainId}`, { sub: "goal", detail: { chain: chainId, sized: goal.estimate?.sizeClass || null, estimated: !!goal.estimate }, ref: { requestId: rec.id, chainId } });
      } catch {}
      if (tooLarge) {
        notes.push(tooLarge);
        return `Goal noted: “${goal.text}”. ${tooLarge} The goal stays **proposed** without a slice.`;
      }
      if (!goal.estimate) {
        notes.push(`The intake estimate could not be made (${estimateErr}): /goal slice <text> writes the slice, then /goal accept.`);
        return `Goal noted: “${goal.text}”. The intake estimate could not be made (${estimateErr}), so the goal stays **proposed** without a slice. Try \`/goal slice <text>\` to write the slice yourself, then \`/goal accept\`; or \`/goal abandon\`.`;
      }
      const e = goal.estimate;
      return [
        `Goal noted: “${goal.text}”.`,
        ``,
        `**Estimate** (${e.model}; an estimate, not a promise): this is a **${e.sizeClass}**-sized goal — ${SIZE_CLASS_HINT[e.sizeClass]}.`,
        `- achievable slice: ${e.achievableSlice}`,
        e.assumptions.length ? `- assumptions: ${e.assumptions.join("; ")}` : "",
        goalPreview(goal),
        ``,
        `Nothing is active yet. \`/goal accept\` makes the slice this session's goal; \`/goal slice <text>\` rewrites it first; \`/goal abandon\` drops it.`,
      ]
        .filter((l) => l !== "")
        .join("\n");
    }
    if (!current) return refuse(`No goal in this session to ${cmd.action}. \`/goal <text>\` proposes one.`);
    if (cmd.action === "slice") {
      if (!open) return refuse(`The goal is ${current.status}; its slice cannot change. \`/goal <text>\` proposes a new one.`);
      const edited = rewriteGoal(current, cmd.text);
      const problem = fit(edited);
      if (problem) return refuse(`Slice unchanged. ${problem}`);
      if (!save(edited)) return stale();
      return current.status === "active"
        ? `Slice rewritten for the active goal: “${cmd.text}”. Your next message says so; the system prompt takes it at the next compaction, so nothing the provider cached is written again.\n\n${goalPreview(edited)}`
        : `Slice rewritten: “${cmd.text}”. \`/goal accept\` activates it.\n\n${goalPreview(edited)}`;
    }
    if (cmd.action === "accept") {
      if (current.status === "active") return refuse(`The goal is already active: “${current.slice}”. \`/goal status\` shows where it stands.`);
      if (current.status !== "proposed") return refuse(`The goal is ${current.status}; \`/goal <text>\` proposes a new one.`);
      if (!current.slice?.trim()) return refuse("There is no slice to accept: the estimate did not produce one. `/goal slice <text>` writes it, then `/goal accept`.");
      const drive = own ? driveFrom(null, memory.now()) : null;
      const problem = fit(current) || (drive && ctx.pre?.goalRoundProblem?.(current, drive));
      if (problem) return refuse(`Goal still proposed. ${problem}`);
      // Driven in a chat Filament runs, whose turns it sends itself (sessions/service.js `turn`); an outside client's
      // goal rides its requests alone.
      if (!save({ ...current, status: "active", acceptedAt: memory.now(), ...(drive ? { drive } : {}) })) return stale();
      changes.push(own ? "goal: accepted and activated, driven round by round" : "goal: accepted and activated");
      return own
        ? `Goal active: “${current.slice}”. It rides every request of this session for every model: said on the next message, at the end of the system prompt from the next compaction on. Its first round starts as this answer ends (or, where something the agent started still runs, once that wakes it), and each turn that ends starts the next by itself, until the agent ends a reply with [goal: done] or [goal: blocked: …], you press Stop or write to the agent, ${DRIVE_ROUNDS} rounds pass, or ${DRIVE_TIME} do. \`/goal hold\` holds it; \`/goal done\` or \`/goal abandon\` closes it.`
        : `Goal active: “${current.slice}”. It rides every request of this session for every model: said on your next message, at the end of the system prompt from the next compaction on. \`/goal done\` or \`/goal abandon\` closes it.`;
    }
    if (cmd.action === "go" || cmd.action === "hold") {
      if (!own) return refuse("Only a goal of a chat Filament runs is driven: an outside client's turns are its own to send.");
      if (current.status !== "active") return refuse(`The goal is ${current.status}: only an active goal is driven. ${current.status === "proposed" ? "\`/goal accept\` activates it." : "\`/goal <text>\` proposes a new one."}`);
      const drive = driveOf(current);
      if (cmd.action === "hold") {
        if (!drive || drive.halted) return refuse(`The goal starts no round by itself now${drive?.halted ? ` (${driveWords(drive)})` : ""}.`);
        if (!save({ ...current, drive: { ...drive, halted: { kind: "held", at: memory.now() } } })) return stale();
        changes.push("goal: held");
        return `Goal held at round ${drive.round}: no round starts by itself until \`/goal go\`. Your messages go to the agent as ever.`;
      }
      // Halted, it goes on; driving, it goes on too — a drive whose round never came (a restart between rounds, say)
      // starts it again —, with as many rounds again from where it stands, and its time again from now.
      const next = driveFrom(drive, memory.now());
      const problem = fit(current) || ctx.pre?.goalRoundProblem?.(current, next);
      if (problem) return refuse(`Goal did not resume. ${problem}`);
      if (!save({ ...current, drive: next })) return stale();
      changes.push(`goal: driven on, to round ${next.cap}`);
      return `Goal driven on from round ${next.round}: its next round starts as this answer ends (or, where something the agent started still runs, once that wakes it), up to round ${next.cap}. It halts sooner after ${DRIVE_TIME}, or as you write to the agent.`;
    }
    if (cmd.action === "done" || cmd.action === "abandon") {
      if (!open) return refuse(`The goal is already ${current.status}.`);
      const status = cmd.action === "done" ? "done" : "abandoned";
      if (!save({ ...current, status, closedAt: memory.now() })) return stale();
      changes.push(`goal: ${status}`);
      // Where memory leaves the chat out, the words offer nothing refused there: no next goal is proposed.
      const after = leftOut ? "The goal stays on the session's record." : "The next message says so, the block leaves the system prompt at the next compaction, and no round starts by itself. The goal stays on the session's record; `/goal <text>` proposes the next one.";
      const rounds = Number(current.drive?.round) || 0;
      return `Goal ${status}: “${current.slice || current.text}”${rounds ? ` — ${rounds} round${rounds === 1 ? "" : "s"} driven` : ""}${current.estimate ? `, sized ${current.estimate.sizeClass}` : ""}. ${after}`;
    }
    return goalStatusText(current, { chainId: goalChain, leftOut: out, missed });
  }
}

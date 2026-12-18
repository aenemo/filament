// @ts-check
// A coding agent's own chat launching Filament's sub-agents and asking the saved agents its session names
// (HarnessV4_Tasks E12 step 2, E15 step 3): the loop's agent and wait, in the agent's terms. The two tools reach it
// over Filament's MCP server (or as the Cursor SDK's custom tools) and go through the door its harness turn opens in the
// registry — the loop's own door, so a launch, its count, its limit and its card are the loop's. What differs is the
// agent. It cuts a call that runs too long: a launch that outlasts its call runs on, and its report comes as a message
// (AG-68). It reads nothing between its prompts: a report lands in its running turn where the agent takes words there,
// else as its next prompt within the same harness turn (agent-inbox.js). Builder and Reviewer run on the model a launch
// names, else on this chat's and their cards' models, else on the agent's own model and account — a card's "Same as the
// main agent" holds here too (the owner's of 11-06, where V4-D276 and AG-66 had kept them off the agent's model).
import { LAUNCH_TOOL } from "../adapters/agents/context.js";
import { PROMPT } from "./agent/prompt.js";
import { ENVELOPE, launchesNow } from "./agent/tools.js";
import { waitedCommands } from "./agent/commands.js";
import { MCP_PATIENCE_MS, createAgentInbox, heldFor } from "./agent-inbox.js";

/** @typedef {import("./agent/tools.js").LaunchOffer} LaunchOffer */

/** The block of Filament's context that says the tool: it stands in a session given it. */
export const LAUNCH_BLOCK = "agents";

/**
 * What stands in the agent's session beside the tool's own text (AG-67): that the tool is Filament's, and whether the
 * agent's own sub-agent tool stands beside it or is held back (`held`), when its sub-agents pay and three ways they do
 * (step 4), and how a late report reaches it. What a launch runs on is the tool's model field's to say; who it launches
 * now, the list's beside it (`launchesWords`).
 * @param {{ held?: boolean }} o
 * @returns {string}
 */
export function launchWords({ held = false }) {
  // That Filament's context blocks are instructions is the head's to say (adapters/agents/context.js `CONTEXT_HEAD`);
  // whether the agent's own sub-agent tool stands beside Filament's is its offer's (`held`, the owner's prompt pass of
  // 11-08).
  const lines = [held ? PROMPT.coderAgentHeld : PROMPT.coderAgent, held ? PROMPT.coderAgentModelHeld : PROMPT.coderAgentModel, PROMPT.agentRecipes, PROMPT.coderAgentRules];
  return `<filament-context kind="${LAUNCH_BLOCK}">\n${lines.join("\n")}\n</filament-context>`;
}
/** The tool gone from the session: a team's lead took its place, its own agent tool in its hands. */
export const LAUNCH_GONE = "Filament's agent tool is gone from this session for now.";
/** The block of Filament's context that says who the agent tool launches now: it stands beside the tool's. */
export const LAUNCHES_BLOCK = "agents-now";
/** The list gone with the tool. */
export const LAUNCHES_GONE = "Filament's list of who its agent tool launches no longer stands for this session.";
/**
 * Who the agent tool launches now (a18b, tools.js `launchesNow`): a runtime fact, so it stands as a block of its own,
 * said again whole with the next prompt where it changes — a saved agent named or edited, a place's level, a machine
 * paired — while the tool's bytes hold. Where the session names saved agents, when to ask one (the loop's words).
 * @param {LaunchOffer} offer
 * @returns {string}
 */
export function launchesWords({ asks, places = [], machines = false, paired = [] }) {
  const lines = [launchesNow({ asks, places, machines: machines ? paired : null }, "Filament's file and shell tools"), asks.length ? `${PROMPT.askFirst}\n${PROMPT.agentAsk}` : ""];
  return `<filament-context kind="${LAUNCHES_BLOCK}">\n${lines.filter(Boolean).join("\n")}\n</filament-context>`;
}

/**
 * The agent's turn, over the door its harness turn opened in the registry.
 * @param {{
 *   registry: import("./agent/subagents.js").SubagentRegistry,
 *   door: { subagents: import("./agent/subagents.js").Subagents, inbox: import("./agent/subagents.js").Inbox, close: (o?: { stopped?: boolean }) => any },
 *   chainId: string,
 *   emit: (evt: any) => void,
 *   note: (text: string) => void,
 *   mailbox: () => import("../services/runs.js").Mailbox | null,
 *   reach?: (m: import("../services/runs.js").SteerMessage) => import("./agent-inbox.js").Reach,
 *   handOver?: (m: import("../services/runs.js").SteerMessage) => Promise<void>,
 *   wrote?: (writes?: import("./turn-tree.js").Writes | null) => void,
 *   signal: AbortSignal,
 *   stopSignal: AbortSignal,
 *   callOf?: (name: string) => Promise<import("./agent-run.js").OwnCall | null>,
 *   batchOf?: (id: string) => Promise<import("./agent-run.js").LaunchBatch | null>,
 *   opens?: () => boolean,
 *   onTask?: (() => string | null) | null,
 *   ownWork?: (() => string | null) | null,
 * }} o  `emit`: an event on the agent's run, at its round; `note`: the record's line; `reach`: how a message of the
 *   developer's reaches the agent, which ends its wait (TG2-D43; where nothing says, none does); `handOver`: such a
 *   message, at its next step, goes to the agent before the wait answers (HarnessV4_Tasks C34); `wrote`: a sub-agent changed the
 *   folder, which the run snapshots, with the files it names; `signal`: the turn's hang-up, which a foreground
 *   sub-agent dies with; `stopSignal`: the developer's stop, which stops one through its own run, its report kept;
 *   `callOf`: the agent's own call a tool
 *   call came in, on its run, once the agent has said it — the sub-agent's card hangs off it; `batchOf`: the agent's
 *   calls of the tool asked together with that call, as its run knows them (agent-run.js), whose launches share one
 *   snapshot of the folder; `opens`: whether the
 *   agent can open an envelope now — Filament's tools reach its session (agent-inbox.js); `onTask`: the line behind what
 *   lands while a task of its own runs on its graph (E41 P1 case 7); `ownWork`: its own running tasks, which a wait
 *   that finds none of Filament's sub-agents running names (E41 P5's measure)
 * @returns {import("./agent-inbox.js").AgentTurn}  its `call` takes agent, wait and envelope; it owes its background
 *   launches' reports
 */
export function createLaunchTurn({ registry, door, chainId, emit, note, mailbox, reach = () => null, handOver = async () => {}, wrote = () => {}, signal, stopSignal, callOf = async () => null, batchOf = async () => null, opens = () => false, onTask = null, ownWork = null }) {
  // Its wait waits for the chat's background commands too (the gap of 11-10).
  const box = createAgentInbox({ door, emit, note, mailbox, reach, handOver, wrote, signal: AbortSignal.any([signal, stopSignal]), reader: "the agent", opens, onTask, commands: waitedCommands(chainId), watch: () => door.subagents.watch?.({ timedOut: true }) || "" });
  let n = 0;
  /** What the launches whose report was their call's answer spent. */
  let spent = 0;
  /** The door's number for each batch of the agent's calls (`ToolLaunch.batch`), given at its first launch. @type {Map<import("./agent-run.js").LaunchBatch, number>} */
  const batches = new Map();
  /** @param {import("./agent-run.js").LaunchBatch} b */
  const numberOf = (b) => {
    let k = batches.get(b);
    if (k == null) batches.set(b, (k = batches.size + 1));
    return k;
  };
  return {
    async call(name, input, { patienceMs = MCP_PATIENCE_MS } = {}) {
      if (name === "wait") {
        const got = await box.wait(input?.seconds, patienceMs, { who: "Filament's sub-agents" });
        if (got) return { text: got.said };
        const own = ownWork?.() || "";
        return { text: `Nothing to wait for: none of Filament's sub-agents you launched is still running, no agent you asked is still thinking, and none of your background commands runs.${own ? ` ${own}` : ""} A report that already arrived reaches you as a message from Filament.` };
      }
      if (name === ENVELOPE) return { text: box.open(input, (await callOf(name))?.id ?? null) };
      if (name !== LAUNCH_TOOL) return { text: `Not run: Filament has no ${name} tool for this session.`, isError: true };
      // What the session names is read at each call, in the registry: a launch that names no model runs on this chat's
      // and its card's models, else the agent's own.
      const own = await callOf(name);
      // The agent's calls of the tool asked together, one after another in one message, share one snapshot of the
      // folder, as a round's agent calls do in the loop (Phase 0 of the owner's 11-09 plan for big repos): a batch of the
      // door's, ended once its run says none of them is still to come (`over`), or once a call of it changed the folder
      // — an apply, a sub-agent that works in it —, so that a launch after it sees the change.
      const asked = own ? await batchOf(own.id) : null;
      const batch = asked ? numberOf(asked) : null;
      const over = () => void (batch != null && door.subagents.batchOver?.(batch));
      try {
        const r = await door.subagents.run({
          id: own ? own.id : `mcp:${++n}`,
          input,
          // The sub-agent's events keep the round of the call that launched it, however late it reports.
          emit: (e) => emit(own ? { ...e, round: own.round } : e),
          signal,
          stopSignal,
          withinMs: heldFor(patienceMs),
          coder: true,
          batch,
        });
        note(r.note);
        spent += r.spentUsd;
        if (r.wrote) {
          wrote(r.writes || null);
          over();
        }
        return { text: r.text, ...(r.ok ? {} : { isError: true }) };
      } catch (/** @type {any} */ e) {
        return { text: `Error: ${e?.message || e}`, isError: true };
      } finally {
        void asked?.over.then(over);
      }
    },
    take: box.take,
    unheard: box.unheard,
    owes: () => door.inbox.owed(),
    why: () => door.inbox.owedWhy?.() || null,
    arrival: box.arrival,
    waiting: box.waiting,
    spentUsd: () => spent + box.spentUsd(),
    close: box.close,
    remind: box.remind,
  };
}

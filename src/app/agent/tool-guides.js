// @ts-check
// Read locally by the loop, coding agents and CLI. These words never ride in a tool list.
// A guide call passes through the tool's usual permissions and pre-tool hooks.
import { THREAD_LIMITS } from "../../core/threads.js";

export const GUIDE_ACTION = Object.freeze({ type: "string", enum: ["run", "guide"], description: "Omit to run. guide returns instructions only." });

/** @param {string} name @param {any} input */
export const asksGuide = (name, input) =>
  typeof input?.action === "string" && input.action.trim().toLowerCase() === "guide" && ["agent", "tasks", "thread", "browser"].includes(name);

/** @param {string} name @param {{ coder: boolean, machines: boolean }} options */
export function toolGuide(name, { coder, machines }) {
  switch (name) {
    case "agent":
      return [
        "Launch with description (3-5 words shown to the person) and prompt. Give a self-contained task, relative paths and what to report. A worker cannot ask questions. Give it only the brief by default to avoid biasing its answer. It has its own context and Filament's file and shell tools in this chat's permission mode. A reviewer keeps no changes.",
        coder
          ? "Calls wait by default. If the call runs out of time the worker continues. To start several together, give each run_in_background: true in the same reply."
          : "Calls in one reply run together, in the background by default. Use run_in_background: false for a report in the result. Use wait to wait, never poll. A worker lacks ask, plan, tasks, agent, wait, thread, flow, skill_craft and come_back.",
        "Background reports arrive as messages or sealed envelopes. The turn waits for them. With agent_id, prompt continues a worker in its existing context or reaches a busy one at its next step. Kind and context are ignored on follow-up. To stop it now use stop: true alone with agent_id. A message would wait. Its partial report and changes survive and you can continue it later.",
        "Use saved_agent only for a name or tag in the person's newest message. Otherwise use subagent_type. Saved agents follow their cards for access and context (default none). Give each the facts and leave out your own leaning for an independent view.",
        "Use context only for work on this conversation. Since the last compaction, folded gives past turns with a line per tool call, window includes the current turn." +
          (coder ? "" : " A fork copies your whole window on your model and carries it on each round."),
        "changes sends a patch before a launch or follow-up. running covers this turn through its last complete round, turn the previous turn, uncommitted the working tree, since:<ref> everything since a commit, tag or branch. Default none unless the card says otherwise.",
        "attach accepts up to 8 paths or picture N (this turn's user images in order, starting at 1), 200,000 text characters total, 3.75 MB per image. Attached text follows the prompt under its name. Files use your own read rules. A binary, PDF, secret file, .git or Filament data path refuses the whole call.",
        "Leave model out unless requested. list_models shows availability, effort levels, price or plan and free seats. Filter by model or provider. Defaults follow the kind's settings, card, then chat agent list, falling back to your model. A configured list fixes eligible models, order, account and row effort. The first eligible row with room runs. An ambiguous, unavailable or unlisted choice is refused. Leave effort out for a fixed row. A conflicting effort is refused. Requested effort uses the nearest supported level at or below it, or model for the model default.",
        coder
          ? "With no provider the current account is preferred where available, then the first available. Default effort follows the chat's setting for that model, else yours. task names your ready graph task. The launch starts it, you apply and finish it."
          : "The first available account in the person's order runs it. Effort defaults to the list setting, then yours.",
        "A worktree starts with your folder including uncommitted changes. With agent_id and prompt, sync brings in later changes under its own. Overlap stops sync before it starts. check accepts 1-5 commands only for editing workers. The worker may run them unasked. Filament checks its worktree after the report and sends failures back up to twice.",
        "Use agent_id with apply_changes and no prompt to merge a worker's files. Give reason to accept failed checks. On overlap the whole apply stops and lists files. markers writes Git conflict markers, mine keeps your overlapping files and applies the rest, send_back asks the worker to redo the change. Graph workers can retry twice automatically. A dependent task waits for apply and the subsequent check. mark_applied records a manual merge without writing and the person can undo the mark.",
        ...(machines ? [
          "Choose a machine for the work, using list_machines first when unsure. It gives capabilities, availability and clones. Combine with list_models for both. On a machine, models filter by name only. Without cwd a Git project can travel as a copy and changes return for apply. No sync or send_back for remote copies. Ignored files, secret files and files over 100 MB never travel. With cwd or without a copy, changes stay in the remote folder or clone. If authorized, commit only that change on its own branch there, push it and fetch it here.",
        ] : []),
      ].join("\n");
    case "tasks":
      return [
        "Start the graph with add, goal and tasks. Each new task needs an id (letter then letters, digits, _ or -) and name. needs must name existing tasks or others in this add, without cycles. needed_by adds dependencies to existing tasks. Relative writes may overlap. change updates unfinished tasks, including running dependencies, or the overall goal.",
        "Add the main steps first, then children under each step as needed, one level only. Children wait for the step's needs. The parent takes no check and completes with its children. thread closes an open memory thread with the task summary. found_by marks a hunt's finding on the Plan page and adds its origin as a dependency. An empty string clears under, thread or found_by.",
        "Start ready tasks as work begins, or reopen completed tasks. Only start several where agents or commands are working alongside you. pause with id and checkpoint (progress, next step and references, up to 200,000 characters). Starting again returns the entire checkpoint. You can change needs and writes while paused.",
        "done takes id and summary plus evidence for acceptance without check. Batch start, done or drop with tasks containing ids and individual fields. Filament runs 1-5 check commands in a copy at completion. Only passing checks finish the task. Clear with []. drop removes dependencies on dropped tasks. close records the outcome and drops open work.",
        "show without id reads the graph. keep saves on disk through compaction. Supply a note (up to 200,000 characters, same title replaces), a picture by name, or permitted files up to 10 MB each. Omit id to store on the graph. read lists them, title opens one, from continues text. Images return as images. find matches all words in each line. forget removes by name.",
        "offer a plan with depth (light outline, standard dependencies and checks, or deep investigation) and side_by_side, then end the reply. parallel suggests at least two independent ready tasks with goal and steps. The answer names what can run together. Acceptance on the card starts their agents.",
        ...(coder ? ["You own every task."] : [
          "by defaults to you. A sub-agent needs goal, steps, acceptance and writes. An explorer only reads and reports, without writes, tests, builds or checks. Workers start when ready and finish by reporting. Filament checks edits before apply, merging overlapping changes three ways. Retry a failed or stopped worker with start and note, using fresh for a new worker with the earlier attempt in its brief. By default the same worker continues.",
          "by command runs 1-5 commands in order in a copy without a model for mechanical work such as mutation tests or builds. Failures name each run and include the end of its output. Supply a timeout for commands that may hang. items supplies up to 500 words (letters, digits and . _ - / : @ + = ,) for {item}, one run each, several in parallel. Exit 0 passes, prefix ! and a space to expect failure. A failed command task can be marked done when failure was the intended finding.",
        ]),
      ].join("\n");
    case "thread":
      return [
        "Give a workstream its own record, for example an advisor who remembers every review. The person can write in either chat. Choose a separate thread for long work needing its own model, sub-agents, permissions or input along the way. The brief is the first message and names the lead, scope and what to send back when. Exchange letters with envelope without tagging. Only notify returns the first completed reply automatically.",
        "as picks an orchestrator or custom agent. Omit it for a standard agent. A custom agent runs in this chat's mode. model can name an orchestrator when as is absent, or its backing model when set. Defaults follow its card then this chat, preferring this chat's provider. Effort uses the nearest supported level at or below the requested one, or model for the model default.",
        "An editing thread gets a branch thread/<title> from the last commit. Uncommitted edits stay here. A read-only thread or a non-Git project shares the folder. Give this folder explicitly to share uncommitted work. Another folder is judged like a write there. Outside Full access a new folder or non-project needs approval.",
        `Start only threads you can track. At most ${THREAD_LIMITS.perMessage} per user message, ${THREAD_LIMITS.depth} levels deep. A thread without a user message counts its starts against its lead's allowance.`,
        ...(machines ? ["Use list_machines on agent to choose a machine. The thread uses this chat's model by default. Its permissions can further restrict this chat's rules. The person approves a project's first copy there. An explicit folder names a path on that machine."] : []),
      ].join("\n");
    case "browser":
      return [
        "The person watches the Browser pane and can take over. Chats on the same host share one browser profile and its sign-ins in desktop Chromium or Chrome. Each chat has its own tabs. Never enter a password, payment detail or secret the person did not give for this page. Ask them to take over.",
        "Read the snapshot for each element's ref (e12). It lasts until the page changes. Navigate, back, forward, reload and actions return a snapshot unless snapshot is false. type uses focus without ref. select accepts value or text. press accepts combinations like Control+A.",
        "Looking works in every mode. click, type, press, select and evaluate ask once per site in Edit, run in Full access and are refused in Read-only. A batch takes up to 20 steps, stops on failure and excludes batch and tabs.",
        "tabs defaults to list. new takes url, select and close take tab. Bare hosts use HTTPS except localhost. Each tab keeps its viewport. The pane shows a scaled view. Filament tells you when the person resizes the viewport. Desktop 1440 x 900, laptop 1280 x 800 (default), tablet 820 x 1180, phone 390 x 844. Custom width 320-2560 and height 320-1600 in CSS pixels.",
        "Scroll defaults to one screen down. wait accepts up to 30000 ms, default 10000 with text. console can filter to errors and warnings. network can filter to failed requests and HTTP status 400 or higher. evaluate returns JSON.",
      ].join("\n");
    default:
      return null;
  }
}

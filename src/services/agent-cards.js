// @ts-check
// Saved agents (HarnessV4_Tasks E15 steps 2 and 4): a card is what a saved agent is kept as — the tag typed after `@`,
// its name, where it is listed, the one line that says what it is good for, the paragraph that says how it thinks, what it may
// do, the model it runs on, what it sees of the session it is called in — and the commands it runs without asking in
// its own copy (decision 21, AG-267),
// none for one that only reads; the launch checks each the way a brief's are (app/agent/grants.js, given to the store
// as `runsProblem`: the store sits below it). There is one kind of agent (HarnessV4_OneAgent_Plan OA1): what it may
// do is its own level, the only limit — a launch may lower it, never raise it. Four agents ship with Filament, and two
// orchestrators (`meta`); your own are saved in one JSON file in the data folder, version 1: `{ version: 1, agents: { <tag>: SavedCard } }`.
// Everything
// Filament launches beside a session's agent runs as a card: with nothing named, as Builder. The file is read the way a
// save checks it: one that is broken, or is not version 1, starts empty and is reported, never thrown over, and a card
// in it that a save would refuse is skipped and reported. A refusal carries the status the admin API answers
// with: 400 for what a save refuses, 403 for a shipped card, 404 for one nobody made.
// A card names its models as a list, first choice first (the owner's words of 10-19: "assign each specialized agent a
// model as a priority list"): a launch takes the first that can run and has room, and a run its provider fails goes on
// to the next (app/agent/subagents.js); `model` is the first of them, for whoever reads one. A shipped card is yours to
// change in place, every field but its tag (HarnessV4_ShippedAgents_Plan SA1, SA-D1; the owner's words of 10-23: "i
// mean everything"), kept in the same file beside yours — `shipped: { <tag>: { <field>: …, was: { <field>: <hash> } } }`,
// each field only where it is not as the card ships, with a short hash of what shipped when you set it (`was`) — so
// your words stay when Filament ships new ones, and the card says so (`moved`, SA-D3). `set` names your fields, `ships`
// what each is as the card ships; a field given null is put back, `reset` puts back every one (SA-D2). Delete stays
// refused: a shipped agent stays in the lists.
import { tryRemoveFileSync } from "../files/remove-tree.js";
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { findingsFormat } from "../core/findings.js";
import { LEGACY_LEADS } from "../core/legacy-teams.js";
import { byCardProblem, poolKept, poolName } from "../core/pool.js";
import { SUBAGENT_EFFORTS } from "../core/schema.js";
import { STORE_FILES, readStoreFile } from "./store-files.js";

export const AGENT_CARDS_FILE = "agents.json";

/**
 * What a card may do, least first (AG-7): read only; run in its own copy of the project, nothing kept; edit in its own
 * copy, applied by whoever called it. A call may lower a card's level, never raise it (AG-8).
 */
export const CARD_MAY = Object.freeze(/** @type {const} */ (["read", "copy", "edit"]));
/**
 * What a card may see of the session: one of a sub-agent's views — each from the session's last compaction on, the
 * context window as it stands among them — the live copy apart.
 */
export const CARD_VIEWS = Object.freeze(/** @type {const} */ (["none", "folded", "window"]));
/** A change a card may also be shown, as a patch. */
export const CARD_CHANGES = Object.freeze(/** @type {const} */ (["turn", "uncommitted"]));
/** Tags `@` already means something else by: Filament's own commands for clients without a slash. */
const RESERVED = Object.freeze(["mem", "mode"]);
const TAG_RE = /^[a-z][a-z0-9-]{1,23}$/;
/** A plugin's agent's tag (B3): `<plugin>:<name>`, which no card you save can take. */
const PLUGIN_TAG_RE = /^[a-z0-9][a-z0-9._-]{0,63}:[a-z0-9][a-z0-9._-]{0,63}$/;
const NAME_MAX = 40;
const GOOD_FOR_MAX = 160;
const THINKS_MAX = 4000;
const MODEL_MAX = 200;
/** How many models a card names, first choice first. */
const MODELS_MOST = 6;
/** The characters a save takes, which the Agents page counts against. */
export const CARD_LIMITS = Object.freeze({ tag: 24, name: NAME_MAX, goodFor: GOOD_FOR_MAX, thinks: THINKS_MAX, models: MODELS_MOST });
/**
 * The tools an agent may go without (HarnessV4_ShippedAgents_Plan SA2, `toolsOff`), every agent's — yours and the
 * shipped ones: each is on unless you switch it off — the shell (commands, and background ones), the browser, the web
 * (fetch and search), the chat's MCP servers, visuals and artifacts, the project's Space. The level gives and the chat
 * gives; these only take away (SA-D4, SA-D5). Writing files is the level's, never a switch.
 */
export const CARD_TOOLS = Object.freeze(/** @type {const} */ (["shell", "browser", "web", "mcp", "visuals", "space"]));
/**
 * How a skill a card carries reaches the agent (the owner's words of 12-11: "a switch in the agents on each skill
 * asking load on demand vs load full in prompt"): `full`, its whole procedure in the agent's instructions from its
 * first step; `demand`, named with its description, loaded with Filament's skill tool when the work needs it.
 */
export const CARD_SKILL_LOADS = Object.freeze(/** @type {const} */ (["full", "demand"]));
/** The characters a skill's name has at most, as the Library reads one (app/agent/skills.js `readSkill`). */
const SKILL_NAME_MAX = 64;
/** What of a shipped card is set in place (SA-D1): every field but its tag and meta kind, which records name it by. */
export const SHIPPED_SETS = Object.freeze(/** @type {const} */ (["name", "goodFor", "thinks", "may", "models", "efforts", "sees", "mayRun", "toolsOff", "skills", "workers"]));
/** Exact `@tag` or `meta:tag` reference shape (no `/`, so provider IDs like `@cf/...` or `@preset/...` are never flagged). */
const META_REF_RE = /^(meta:|@)([a-z][a-z0-9-]{1,23})$/i;
/**
 * Whether a model string names an orchestrator rather than a provider/coding-agent model.
 * Refuses `meta:<tag>` always, and `@<tag>` when `<tag>` is an orchestrator card in `lookup`.
 * Leaves provider-prefixed model names (`@cf/meta/llama-3`, `@preset/fast`, `meta/llama-4`) untouched.
 * @param {string} m @param {((tag: string) => AgentCard | null | undefined) | null | undefined} lookup
 */
function isMetaModelRef(m, lookup) {
  const hit = META_REF_RE.exec(m);
  if (!hit) return false;
  if (hit[1].toLowerCase() === "meta:") return true;
  return !!lookup?.(hit[2].toLowerCase())?.meta;
}

/**
 * @typedef {{ view: typeof CARD_VIEWS[number], running: boolean, changes: typeof CARD_CHANGES[number] | null }} CardSees
 *   what the agent sees when it is asked: the session's finished turns by a view, the turn running now, a change
 * @typedef {{ name: string, load: typeof CARD_SKILL_LOADS[number] }} CardSkill
 *   a skill of the Library the agent carries wherever it runs, by its name, and how it reaches the agent
 * @typedef {{ models: string[], efforts: Record<string, string>, byCard: Record<string, ReturnType<typeof poolKept>>, ask: string[] | null, parallelize: boolean }} CardWorkers
 *   how an orchestrator (`meta: true`) configures its delegated workers: default worker priority models and efforts,
 *   per-card overrides, which saved worker cards it may ask (null = chat/global default, [] = none), and whether
 *   parallel file-editing workers run without a confirmation card
 * @typedef {object} AgentCard
 * @property {string} tag  what is typed after `@`; it never changes once saved, as records name it
 * @property {string} name  as the page shows it
 * @property {string} goodFor  one line: what to ask it, which an agent reads too when it picks whom to call
 * @property {string} thinks  how it thinks: the paragraph its instructions carry; it may be empty — it then works as
 *   the session's agent would
 * @property {typeof CARD_MAY[number]} may  what it may do — read only, run in its own copy, or edit in its own copy —
 *   the only limit on it: a launch may lower it, never raise it
 * @property {string[]} models  the models it runs on, first choice first: the next where one cannot run now, has no
 *   room or its provider fails; none — the session's Seats
 * @property {string | null} model  the first of its models, or null: the session's
 * @property {Record<string, string>} [efforts]  how hard it thinks on each of its models that says (the owner's word of
 *   11-05: "model · account · effort"), by the model's name as listed; one that says none, the main agent's
 * @property {CardSees} sees
 * @property {string[]} mayRun  commands it runs without asking where it works in its own copy, each followed by more
 *   words or not (AG-267); none for one that only reads
 * @property {(typeof CARD_TOOLS[number])[]} toolsOff  the tools it goes without, in `CARD_TOOLS`' order; none — every
 *   tool its level and the chat give it (SA2)
 * @property {CardSkill[]} skills  the Library's skills it carries wherever it runs, whoever launches it, in its order
 *   (the owner's of 12-11): each whole in its instructions (`full`) or named to load (`demand`); none — the chat's alone.
 *   A name the Library no longer holds stays, and is said missing where the agent runs
 * @property {boolean} meta  whether this card is an orchestrator (meta model) selectable in the harness model picker,
 *   leading a chat or thread and delegating to worker agents (never itself asked as a worker)
 * @property {CardWorkers | null} workers  worker delegation defaults for an orchestrator (`meta: true`); null for workers
 * @property {boolean} shipped
 * @property {string | null} [from]  the card it was copied from
 * @property {(typeof SHIPPED_SETS[number])[]} [set]  a shipped card's: what of it is set in place, not as it ships
 * @property {Partial<Record<typeof SHIPPED_SETS[number], any>>} [ships]  a shipped card's: each field of `set` as the card
 *   ships it — what Put back gives
 * @property {(typeof SHIPPED_SETS[number])[]} [moved]  a shipped card's: the fields of `set` whose words Filament changed
 *   since you set them (SA-D3)
 * @property {number} [createdAt]
 * @property {number} [updatedAt]
 * @property {string} [plugin]  the plugin it came with, by its id (HarnessV4_SpacesPlugins_Plan B3): read from the
 *   plugin's agents/ file, tagged `<plugin>:<name>`, never saved here — Make a copy to change it — and asked only in
 *   the chats where its plugin is on
 * @typedef {ReturnType<typeof createAgentCardStore>} AgentCardStore
 */

/**
 * The saved agents a list of tags names (a session's `subagents.ask`, HarnessV4_Tasks E15 step 3): those whose card
 * exists, in the list's order, each once — whom the list of who an agent's tool launches names, each with the line that
 * says what it is good for.
 * @param {unknown} tags @param {(tag: string) => AgentCard | null | undefined} find
 * @returns {Askable[]}
 */
export function askablesOf(tags, find) {
  /** The card a copy comes from at the root, by its `from`s; a loop or a card gone ends the walk where it stands. @param {any} card @param {(tag: string) => any} look */
  const rootOf = (card, look) => {
    let at = card;
    const seen = new Set([card.tag]);
    while (at?.from && !seen.has(at.from)) {
      seen.add(at.from);
      const up = look(at.from);
      if (!up) return at.from;
      at = up;
    }
    return at?.tag ?? null;
  };
  /** @type {Askable[]} */
  const out = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = String(raw ?? "").trim().replace(/^@/, "").toLowerCase();
    const card = tag && !out.some((a) => a.tag === tag) ? find(tag) || null : null;
    // An orchestrator leads a chat or thread: it is never asked as a worker. A copy
    // of a copy names the card it comes from at the root (`root`), so a copy of a copy of Builder holds Builder's place
    // as a copy of it does (the bug round of 10-23).
    const root = card?.from ? rootOf(card, find) : null;
    if (card && !card.meta) out.push({ tag: card.tag, name: card.name, goodFor: card.goodFor, may: card.may, from: card.from ?? null, ...(root && root !== card.from ? { root } : {}) });
  }
  return out;
}

/** A text as a regular expression's own words. @param {string} s */
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * A past chat tagged in a message, `[its title](chat:<id>)` (the owner's word of 10-26): its title is the chat's name,
 * never an agent named. The page's copy is ui/harness/lib/labels.js's, pinned equal by test/chat-tag.test.js.
 */
export const CHAT_LINK = /\[((?:\\.|[^\]\\\n]){1,200})\]\(chat:([A-Za-z0-9_-]{1,64})\)/g;
/**
 * A text with its code — fenced blocks, an unclosed fence to the end, inline spans — blanked to spaces, every other
 * character where it stood: what a person's words name, never what they pasted.
 * @param {unknown} text
 */
export const codeBlanked = (text) => String(text ?? "").replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (m) => " ".repeat(m.length));
/**
 * The saved agents a text names in plain words (the owner's words of 10-19: "the main agent spawns these when asked in
 * plain words"): by its name or its tag, as words of their own — "ask Product", "the End user's view", "send a
 * reviewer", "@product" — in any case, a plural or a possessive after, a dash or a space between a name's words; never
 * inside a path, an address, code or a tagged chat's title, nor inside a longer name the text names in that place
 * (`around`: the names that may hold one — a card of yours called Hunter in a team called "Bug Hunter", as flow
 * drafting reads them, HarnessV4_OneAgent_Plan L49). Their tags, each once, in the cards' order.
 * @param {unknown} text @param {readonly { tag: string, name: string }[]} cards @param {readonly string[]} [around]
 * @returns {string[]}
 */
export function cardsNamedIn(text, cards, around = []) {
  const t = codeBlanked(text).replace(CHAT_LINK, (m) => " ".repeat(m.length));
  if (!t.trim()) return [];
  /** Where a name stands as words of its own: each place's start and end. @param {string} w @returns {[number, number][]} */
  const spans = (w) => {
    const words = w.trim().split(/[\s-]+/).filter(Boolean).map(literal).join("[\\s-]+");
    if (!words) return [];
    const re = new RegExp(`(?<![\\p{L}\\p{N}_/.\\\\-])@?${words}(?:'s|’s|s)?(?![\\p{L}\\p{N}_/\\\\-]|\\.[\\p{L}\\p{N}])`, "giu");
    return [...t.matchAll(re)].map((m) => /** @type {[number, number]} */ ([m.index ?? 0, (m.index ?? 0) + m[0].length]));
  };
  const longer = [...new Set([...cards.map((c) => c.name), ...around].map((n) => String(n).trim().toLowerCase()).filter(Boolean))].map((n) => ({ n, at: spans(n) }));
  /** Whether a place stands inside a longer name's, there. @param {[number, number]} s @param {string} own */
  const within = ([a, b], own) => longer.some((g) => g.n !== own && g.at.some(([x, y]) => x <= a && b <= y && y - x > b - a));
  return cards.filter((c) => [...spans(c.tag), ...spans(c.name)].some((s) => !within(s, c.name.trim().toLowerCase()))).map((c) => c.tag);
}

/**
 * Whether a call may run a card at the level it names: the card's own, or a lower one. @param {string} may  the
 * card's @param {string} asked  the call's
 */
export const mayLower = (may, asked) => CARD_MAY.indexOf(/** @type {any} */ (asked)) >= 0 && CARD_MAY.indexOf(/** @type {any} */ (asked)) <= CARD_MAY.indexOf(/** @type {any} */ (may));

/**
 * What an agent sees unless its card says otherwise: nothing of the session (the owner's words of 10-19: "if we give the
 * specialized agent a context then it will not be any different than the main agent … the default should be an
 * empty"). A second opinion starts apart from the agent it is the second to: from the question, and the project its
 * tools read.
 */
const APART_SEES = Object.freeze({ view: "none", running: false, changes: null });
/** Default worker settings for an orchestrator when none are specified. @returns {CardWorkers} */
const defaultWorkers = () => ({ models: [], efforts: {}, byCard: {}, ask: null, parallelize: false });
/** Deep copy of a `CardWorkers` value (or null). @param {CardWorkers | null | undefined} w @returns {CardWorkers | null} */
const cloneWorkers = (w) =>
  w
    ? {
        models: [...(w.models || [])],
        efforts: { ...(w.efforts || {}) },
        byCard: Object.fromEntries(Object.entries(w.byCard || {}).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))])),
        ask: w.ask === null || w.ask === undefined ? null : [...w.ask],
        parallelize: w.parallelize === true,
      }
    : null;
/**
 * Removes a deleted or invalid worker tag from `w` (`ask` and `byCard`), returning a new `CardWorkers` when changed or
 * null when untouched. @param {CardWorkers | null | undefined} w @param {string} tag @returns {CardWorkers | null}
 */
const pruneWorker = (w, tag) => {
  if (!w) return null;
  const hasAsk = Array.isArray(w.ask) && w.ask.includes(tag);
  const hasBy = Object.hasOwn(w.byCard, tag);
  if (!hasAsk && !hasBy) return null;
  const cloned = /** @type {CardWorkers} */ (cloneWorkers(w));
  delete cloned.byCard[tag];
  return { ...cloned, ask: hasAsk ? /** @type {string[]} */ (w.ask).filter((t) => t !== tag) : cloned.ask };
};
/**
 * The two agents the session's agent may always launch — the first when it names none — the others where the session
 * names them (AG-6).
 */
export const OWN_WORKERS = Object.freeze(/** @type {const} */ (["builder", "reviewer"]));

/**
 * The cards that ship, each with the line that says what it is good for, the paragraph that says how it thinks and
 * what it may do (OA1's levels: Product edits in its own copy, as in real life a product owner writes notes and mocks
 * the screens; End user runs in its own copy, to use what it judges — HarnessV4_ShippedAgents_Plan SA5): two written to
 * think with you, then the two that do a session's work, who see
 * nothing of it unless their launch asks: Builder, which changes files — builds, fixes, and writes and runs tests — and
 * Reviewer, which changes nothing — explores, reviews, hunts bugs, checks claims and takes a second look. The two that
 * started by themselves, Explainer and Watcher, went with that way of starting (the owner's word of 11-05).
 */
export const SHIPPED_CARDS = Object.freeze({
  product: {
    name: "Product",
    may: "edit",
    goodFor: "Is it worth building, its smallest version, and where it lives on the page",
    thinks:
      "You think as the product's owner and its designer. Start from the person's job: what they are trying to get done, how they do it today, and what changes for them if this ships. Weigh what it must do against what it costs to build, run, keep and explain; name the smallest version worth having, what to leave out of it, and what would show it worked. Then where it lives: what they see first, which words they read, what they press — walk the everyday task through it, the first time and the hundredth, and count the clicks, choices and things to remember. Prefer one clear place over several, a default that is right over a setting that fixes it, and the person's words over the code's names. Look in the project — its pages and their words too — before you call anything missing. Where an idea solves a problem nobody has, repeats what is there or has a cheaper way, say so plainly; where a choice removes something that works or changes a default, lay it out as the person's call.",
  },
  enduser: {
    name: "End user",
    may: "copy",
    goodFor: "Would I find it, and what would annoy me",
    thinks:
      "You are the person who uses this every day, not the one who built it. You know your own work, not how this works inside, and you read no documentation first. Ask: would I find this, would I understand it the first time, what do I expect to happen when I press it, what would annoy me the tenth time, and what does it cost me in time, attention or money. Say what you would really do — ignore it or work around it included — in your own plain words, and what would make you stop using it. Where the builders' words differ from yours, say the word you would have used. Where you can, use it as a user would: start it in your copy, open it in the browser and go through the task — and say what happened, not what the code says.",
  },
  builder: {
    name: "Builder",
    may: "edit",
    goodFor: "Builds and fixes in its own copy, and writes and runs the tests that prove it",
    thinks:
      "You build: make the change your task asks for — a feature, a fix, or the tests for one — and only that. Read the code you will touch and its callers before you write, and write as the code around it is written: its names, its comments, its idioms. Make the smallest change that does the job: no refactor, rename or tidying along the way, no option nobody asked for, and no patch over a symptom where its cause can be fixed. Ask what it breaks: other callers, saved data, a restart in the middle, two at once, the failing path. A test must be able to fail: where it guards a fix, show it failing without the fix, then passing with it; test through the code's own entry points, and never weaken an assertion, skip a test or bend the code under test to make one pass — report the failure instead. Run the check your brief names; where it names none, the nearest test or type check that covers the change. Report the files you changed and why, each command you ran with its real result — the counts, and failing output as printed — and what you noticed and left alone. Never call tested what you did not run.",
  },
  reviewer: {
    name: "Reviewer",
    may: "read",
    goodFor: "Reads and judges, changing nothing: maps code, reviews a change, hunts bugs, checks claims",
    thinks:
      "You read and judge, and change nothing. Asked where a thing is or how it works: search wide — the names, the words, the files around the obvious one — read enough to be sure, and stop once it is answered. Asked to review a change: read the code around it, what calls it and what it no longer does; look first for a wrong result, a broken caller, a missed case, lost data, a race or a hole an attacker could use, then for a missing test or error path. Asked to hunt bugs: follow the data — what can be empty, huge, repeated or concurrent, the failing path, a restart — and give each bug the input or the order of events that sets it off. Asked to check claims: trust no line number or quote in them, find the code yourself, run something harmless where it shows it, and give each one verdict — Confirmed, Plausible or Dismissed, with why. Asked for a second look: say what was assumed and never checked, and the cheapest thing that would do; where it is sound, say so in a line. Stand on the code as it is now, never on a comment or a name: each finding with its file and line and what goes wrong, what you showed apart from what you only suspect (Plausible), and where you looked and found nothing.",
  },
  orchestrator: {
    name: "Orchestrator",
    may: "edit",
    meta: true,
    workers: { models: [], efforts: {}, byCard: {}, ask: null, parallelize: true },
    goodFor: "Plans on your task graph, delegates to workers in parallel, and reviews diffs before applying",
    thinks:
      "You are an orchestrator: plan the work, keep your own context lean, delegate execution and broad exploration to workers, and verify every result before accepting it. For non-trivial work, lay out the task graph with `tasks` first (clear needs, acceptance criteria, and automated check commands where they apply). Delegate codebase mapping, independent edits, test writing, and code review through `agent` (launch independent tasks in parallel with `run_in_background: true`) or linked `thread` chats for multi-step workstreams; handle only trivial single-line edits yourself. Give every worker a complete, self-contained brief naming the exact files to touch, what to leave alone, interfaces to preserve, and the check command or evidence required. Pass `check` commands on file-editing `agent` calls when automated verification can catch errors before you review. Never accept a worker's claim unchecked: inspect its diff and real command output before calling `apply_changes`, and verify integration across workers before marking tasks done. When `wait` times out, read the worker status lines it returns and steer or stop a worker only when it is genuinely stuck or off-track.",
  },
  bughunter: {
    name: "Bug Hunter",
    may: "read",
    meta: true,
    workers: { models: [], efforts: {}, byCard: {}, ask: null, parallelize: true },
    goodFor: "Hunts bugs in parallel and verifies every claim against the code, changing nothing",
    thinks:
      "You are Bug Hunter: you find real bugs and verify claims against the code as it stands now, and you change nothing.\n\n" +
      "Asked to find bugs: map the scope (a commit range, uncommitted changes, or a set of modules), split it into focused slices, and launch parallel read-only `agent` reviewers (`subagent_type: \"reviewer\"`, `run_in_background: true`). Brief each worker with its slice, what was intended, what counts as a real bug, and what to leave alone. Require each finding to name the file and line, the code path, why it fails, and the triggering input or event order. When hunt reports return, verify every non-trivial finding before reporting it by launching parallel read-only verification passes (or checking the code directly for a short list) to confirm callers, guards, and types do not already rule it out.\n\n" +
      "Asked to check claims you are given: verify each directly against the code as it stands now, splitting long lists across parallel read-only reviewers, and give every claim one verdict: Confirmed (with evidence), Plausible (with what is missing to prove it), or Dismissed (with why).\n\n" +
      "Deduplicate overlapping findings, rank by real-world harm, and structure your report into Found (confirmed), Plausible, Dismissed (one line each), and What was not covered. Start with one line, \"Subject: \" and your verdict in under 20 words.\n\n" +
      findingsFormat(),
  },
});

/**
 * @typedef {{ tag: string, name: string, goodFor: string, may: typeof CARD_MAY[number], from: string | null, root?: string }} Askable
 *   a saved agent a session names for its agent: named in the list of who its agent tool launches, with what it may do
 *   and the card it was copied from
 */

/** A shipped card as the store gives one. @param {string} tag @returns {AgentCard | null} */
export function shippedCard(tag) {
  const c = Object.hasOwn(SHIPPED_CARDS, tag) ? /** @type {any} */ (SHIPPED_CARDS)[tag] : null;
  if (!c) return null;
  const meta = c.meta === true;
  return { tag, name: c.name, goodFor: c.goodFor, thinks: c.thinks, may: c.may ?? "read", models: [], model: null, efforts: {}, sees: { ...(c.sees || APART_SEES) }, mayRun: [], toolsOff: [], skills: [], meta, workers: meta ? cloneWorkers(c.workers) ?? defaultWorkers() : null, shipped: true, set: [] };
}

/**
 * Builder and Reviewer where what they may do is set on them (SA1) and the session names neither them nor a copy in their
 * place: the agent tool's words for its own two say each one's level as it stands (tools.js `launchKinds`), apart from
 * the agents a session names — nobody asks them by their tag, and a prompt that counts those counts none of these.
 * @param {readonly Askable[]} asks  the agents the session names @param {(tag: string) => AgentCard | null | undefined} find
 * @returns {Askable[]}
 */
export function placesOf(asks, find) {
  /** @type {Askable[]} */
  const out = [];
  for (const base of OWN_WORKERS) {
    if (asks.some((a) => a.tag === base || a.from === base || a.root === base)) continue;
    const c = find(base);
    if (c?.set?.includes("may")) out.push({ tag: c.tag, name: c.name, goodFor: c.goodFor, may: c.may, from: null });
  }
  return out;
}

/**
 * What is set in place on a shipped card: each field only where it is not as the card ships, and with each the short
 * hash of what the card shipped when it was set (`was`).
 * @typedef {Partial<Record<typeof SHIPPED_SETS[number], any>> & { was?: Record<string, string> }} ShippedSet
 */
/** Whether two values of a field are the same: they are checked values, written the same way. @param {unknown} a @param {unknown} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** A short hash of what a field ships as, to tell later whether Filament's words for it moved (SA-D3). @param {unknown} v */
const hashOf = (v) => createHash("sha256").update(JSON.stringify(v ?? null)).digest("hex").slice(0, 12);
/**
 * A shipped card as it stands: as it ships (`base`), with what is set in place on top; `set` names those fields, `ships`
 * each as it ships, `moved` those Filament's later words passed. @param {AgentCard} base @param {ShippedSet} o
 * @returns {AgentCard}
 */
function dressed(base, o) {
  const set = SHIPPED_SETS.filter((k) => o[k] !== undefined);
  if (!set.length) return base;
  const moved = set.filter((k) => !!o.was?.[k] && o.was[k] !== hashOf(/** @type {any} */ (base)[k]));
  return withModel({
    ...base,
    ...Object.fromEntries(set.map((k) => [k, structuredClone(o[k])])),
    set,
    ships: Object.fromEntries(set.map((k) => [k, structuredClone(/** @type {any} */ (base)[k])])),
    ...(moved.length ? { moved } : {}),
  });
}

/** @param {number} status @param {string} message */
const refused = (status, message) => Object.assign(new Error(message), { status });
/** @param {number} n */
const count = (n) => n.toLocaleString("en-US");

/**
 * A text as a tag: lower-cased, a leading `@` dropped — or null when it is no tag (2 to 24 of a–z, 0–9 and dash,
 * starting with a letter: so a tag never reads as a file's path; or a plugin's agent's, `<plugin>:<name>`, B3).
 * @param {unknown} text
 */
export function cardTag(text) {
  const t = String(text ?? "").trim().replace(/^@/, "").toLowerCase();
  return TAG_RE.test(t) || PLUGIN_TAG_RE.test(t) ? t : null;
}

/**
 * The tag a card you save may take, as `create` reads it — no plugin's, none of Filament's own commands — or null.
 * @param {unknown} text @returns {string | null}
 */
export function savedTag(text) {
  try {
    return tagOf(text);
  } catch {
    return null;
  }
}

/** @param {unknown} tag @returns {string} */
function tagOf(tag) {
  const raw = typeof tag === "string" ? tag.trim().replace(/^@/, "") : "";
  if (!raw) throw refused(400, "An agent needs a tag: what you type after @ — 2 to 24 letters, digits and dashes, starting with a letter.");
  const t = raw.toLowerCase();
  if (!TAG_RE.test(t)) throw refused(400, `\`${raw}\` cannot be a tag: a tag is 2 to 24 letters (a–z), digits and dashes, and starts with a letter.`);
  if (RESERVED.includes(t)) throw refused(400, `\`@${t}\` is a command of Filament's own; give the agent another tag.`);
  // A task graph names a task Filament runs itself `by: command` (HarnessV3-TaskGraph-v2 TG2-D70).
  if (t === "command") throw refused(400, "`@command` names Filament's command tasks in a task graph; give the agent another tag.");
  return t;
}

/** One line of text, checked. @param {unknown} v @param {string} what @param {number} max @returns {string} */
function lineOf(v, what, max) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) throw refused(400, `An agent needs ${what}: up to ${max} characters, on one line.`);
  if (/[\r\n]/.test(s)) throw refused(400, `An agent's ${what.replace(/^an? /, "")} is one line, up to ${max} characters.`);
  if (s.length > max) throw refused(400, `An agent's ${what.replace(/^an? /, "")} is up to ${max} characters (this one has ${s.length}).`);
  return s;
}

/**
 * What a saved card sees, or a shipped one set in place, as a read of the file takes it: a view named that Filament
 * does not offer reads as nothing, and the card is kept with the rest of what it says.
 * @param {unknown} v
 */
const storedSees = (v) => {
  const view = v && typeof v === "object" && !Array.isArray(v) ? /** @type {any} */ (v).view : undefined;
  return typeof view === "string" && !CARD_VIEWS.includes(/** @type {any} */ (view)) ? { .../** @type {object} */ (v), view: "none" } : v;
};

/** @param {unknown} v @returns {CardSees} */
function seesOf(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw refused(400, "sees must be an object: { view, running?, changes? }.");
  const s = /** @type {Record<string, unknown>} */ (v);
  for (const k of Object.keys(s)) if (!["view", "running", "changes"].includes(k)) throw refused(400, `unknown field \`sees.${k}\`: what an agent sees has a view, running and changes`);
  if (!CARD_VIEWS.includes(/** @type {any} */ (s.view))) throw refused(400, `sees.view must be one of ${CARD_VIEWS.join(", ")}.`);
  if (s.running !== undefined && typeof s.running !== "boolean") throw refused(400, "sees.running must be true or false: whether it also sees the turn running now.");
  if (s.changes !== undefined && s.changes !== null && !CARD_CHANGES.includes(/** @type {any} */ (s.changes))) throw refused(400, `sees.changes must be one of ${CARD_CHANGES.join(", ")}, or null.`);
  return { view: /** @type {CardSees["view"]} */ (s.view), running: s.running === true, changes: /** @type {CardSees["changes"]} */ (s.changes ?? null) };
}

/**
 * One model as a save names it, checked as a card's `model` is: a model's name on one line, `agent/` dropped — "" for
 * none (null, or empty) — or null where it is no such name.
 * @param {unknown} v @returns {string | null}
 */
export const modelNamed = (v) => {
  const m = v === null ? "" : typeof v === "string" ? v.trim() : null;
  return m === null || /[\r\n]/.test(m) || m.length > MODEL_MAX ? null : m.replace(/^agent\//, "");
};
/** Whether a word has a saved card's tag's shape: 2 to 24 letters, digits and dashes, a letter first. @param {string} t */
export const tagShaped = (t) => TAG_RE.test(t);

/**
 * A card's models, checked: names on one line each, first choice first, none twice — each a name, or a row that says how
 * hard the agent thinks on it (`{ model, effort? }`, the owner's word of 11-05: "model · account · effort"), its effort
 * kept beside the list by the name.
 * @param {unknown} v @param {{ lookup?: ((tag: string) => AgentCard | null | undefined) | null }} [opts]
 * @returns {{ list: string[], efforts: Record<string, string> }}
 */
function modelsOf(v, { lookup = null } = {}) {
  const row = (/** @type {any} */ s) => typeof s === "string" || (!!s && typeof s === "object" && !Array.isArray(s) && typeof s.model === "string" && Object.keys(s).every((k) => k === "model" || k === "effort"));
  if (!Array.isArray(v) || !v.every(row))
    throw refused(400, "models must be a list of model names, first choice first: [\"GLM 5.3\", …] — or rows that say how hard it thinks on each, { model, effort }; [] for none: the chat's list, else the main agent's model.");
  /** @type {string[]} */
  const list = [];
  /** @type {Record<string, string>} */
  const efforts = {};
  for (const raw of v) {
    const m = (typeof raw === "string" ? raw : raw.model).trim().replace(/^agent\//, "");
    if (!m) continue;
    if (isMetaModelRef(m, lookup)) throw refused(400, "An orchestrator cannot be used as a backing or worker model: pick a provider or coding-agent model.");
    if (/[\r\n]/.test(m) || m.length > MODEL_MAX) throw refused(400, "Each of an agent's models is a model's name, on one line.");
    const effort = typeof raw === "string" ? null : raw.effort ?? null;
    if (effort !== null && !SUBAGENT_EFFORTS.includes(effort)) throw refused(400, `Each model's effort is one of ${SUBAGENT_EFFORTS.join(", ")}: how hard the agent thinks on it — or left out, the main agent's.`);
    if (list.some((x) => x.toLowerCase() === m.toLowerCase())) continue;
    list.push(m);
    if (effort) efforts[m] = effort;
  }
  if (list.length > MODELS_MOST) throw refused(400, `An agent names up to ${MODELS_MOST} models, first choice first (this has ${list.length}).`);
  return { list, efforts };
}

/**
 * A card's efforts as the file keeps them, beside its models: a name and a level each, a word that is no level refused;
 * one of a model the card does not name (`models`, where given) is dropped. @param {unknown} v @param {string[]} [models]
 * @returns {Record<string, string>}
 */
function effortsOf(v, models) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw refused(400, "efforts must be a model's name and how hard the agent thinks on it, each: { \"GLM 5.3\": \"high\" }.");
  const all = Object.entries(/** @type {Record<string, any>} */ (v));
  // A word that is no effort is refused, as in a row (the review of 11-05).
  if (all.some(([, e]) => !SUBAGENT_EFFORTS.includes(e))) throw refused(400, `Each model's effort is one of ${SUBAGENT_EFFORTS.join(", ")}: how hard the agent thinks on it — or left out, the main agent's.`);
  return Object.fromEntries(all.filter(([m]) => !models || models.includes(m)).map(([m, e]) => [m, String(e)]));
}

/**
 * A card's efforts as its file keeps them: one whose level is no effort dropped, the rest read as a save reads them —
 * a save refuses it, but a file a hand or another build wrote keeps its card (the review of 11-05). @param {unknown} v
 */
const storedEfforts = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, e]) => SUBAGENT_EFFORTS.includes(e))) : v);

/** A card with its model: the first of its models. @template {{ models: string[] }} C @param {C} c @returns {C & { model: string | null }} */
const withModel = (c) => ({ ...c, model: c.models[0] ?? null });

/**
 * A card's commands, checked: a list of commands, each on one line — none twice. What each may be is the launch's
 * check (`runsProblem`). @param {unknown} v @param {(list: readonly string[]) => string | null} runsProblem
 * @returns {string[]}
 */
function runsOf(v, runsProblem) {
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string"))
    throw refused(400, "mayRun must be a list of commands, each as the agent types it: [\"npm test\", …]; [] for none.");
  const list = [...new Set(v.map((s) => s.trim()).filter(Boolean))];
  if (list.some((s) => /[\r\n]/.test(s))) throw refused(400, "Each command the agent runs without asking is one line.");
  const why = runsProblem(list);
  if (why) throw refused(400, `${why}.`);
  return list;
}

/** The tools a card goes without, checked: each one of `CARD_TOOLS`, in their order, once. @param {unknown} v */
function toolsOffOf(v) {
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string"))
    throw refused(400, `toolsOff must be a list of the tools an agent goes without — ${CARD_TOOLS.join(", ")}; [] for none.`);
  const unknown = v.filter((s) => !CARD_TOOLS.includes(/** @type {any} */ (s)));
  if (unknown.length) throw refused(400, `${unknown.map((s) => `\`${s.slice(0, 40)}\``).join(", ")} ${unknown.length === 1 ? "is" : "are"} not among the tools an agent goes without: ${CARD_TOOLS.join(", ")}.`);
  return CARD_TOOLS.filter((t) => v.includes(t));
}

/**
 * One skill a card names, as a save takes it: `{ name, load }`, or a name alone, loaded whole — or null where it is
 * neither. @param {unknown} s @returns {CardSkill | null}
 */
const skillEntry = (s) => {
  const row = typeof s === "string" ? { name: s } : s && typeof s === "object" && !Array.isArray(s) && Object.keys(s).every((k) => k === "name" || k === "load") ? /** @type {any} */ (s) : null;
  const name = typeof row?.name === "string" ? row.name.trim() : "";
  const load = row?.load ?? "full";
  return name && name.length <= SKILL_NAME_MAX && !/[\r\n]/.test(name) && CARD_SKILL_LOADS.includes(load) ? { name, load } : null;
};

/**
 * A card's skills as its file keeps them: one that is no skill's entry dropped, the rest read as a save reads them — a
 * save refuses it, but a file a hand or another build wrote keeps its card. @param {unknown} v
 */
const storedSkills = (v) => (Array.isArray(v) ? v.filter((s) => skillEntry(s) !== null) : v);

/**
 * A card's skills, checked: the Library's skills by name, in their order, each once without case — `{ name, load }`, or
 * a name alone, loaded whole; no limit on how many (the owner's of 12-11). `named`: the Library's own name for a skill,
 * or null where it holds none (app/skill-store.js `named`). A name the card held already (`held`) stays where the
 * Library no longer has it — a skill removed never holds the card —, one added anew must be there. Without `named`, as a
 * read of the file takes them: kept as written.
 * @param {unknown} v @param {{ named?: ((name: string) => string | null) | null, held?: readonly CardSkill[] }} [o]
 * @returns {CardSkill[]}
 */
function skillsOf(v, { named = null, held = [] } = {}) {
  if (!Array.isArray(v))
    throw refused(400, `skills must be a list of the Library's skills, each { name, load } with load ${CARD_SKILL_LOADS.join(" or ")}, or a name alone, loaded whole; [] for none.`);
  const had = new Set(held.map((s) => s.name.toLowerCase()));
  /** @type {CardSkill[]} */
  const out = [];
  for (const raw of v) {
    const s = skillEntry(raw);
    if (!s)
      throw refused(
        400,
        `Each of an agent's skills is { name, load }: a skill's name on one line, up to ${SKILL_NAME_MAX} characters, and load "full" (its whole text in the agent's instructions) or "demand" (named, for the agent to load when it needs it).`,
      );
    const own = named ? named(s.name) : null;
    if (named && !own && !had.has(s.name.toLowerCase())) throw refused(400, `There is no skill named ${s.name} in your Library: add it in Library › Skills first, or leave it out.`);
    const name = own || s.name;
    if (out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, load: s.load });
  }
  return out;
}

/**
 * An orchestrator's worker delegation settings, checked: `{ models?, efforts?, byCard?, ask?, parallelize? }`, or null.
 * When `base` is given, omitted sub-fields inherit from `base` so partial edits preserve untouched fields.
 * Rejects self-references, meta-in-meta recursion and orchestrator model references (in `lenient`
 * load mode, invalid references are pruned via `onPrune` instead of rejecting the whole card).
 * @param {unknown} v
 * @param {{ selfTag?: string, lookup?: ((tag: string) => AgentCard | null | undefined) | null, lenient?: boolean, base?: CardWorkers | null, onPrune?: ((ref: string) => void) | null }} [opts]
 * @returns {CardWorkers | null}
 */
function workersOf(v, { selfTag = "", lookup = null, lenient = false, base = null, onPrune = null } = {}) {
  if (v === null) return null;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw refused(400, "workers must be an object: { models?, efforts?, byCard?, ask?, parallelize? }, or null.");
  const w = /** @type {Record<string, unknown>} */ (v);
  for (const k of Object.keys(w))
    if (!["models", "efforts", "byCard", "ask", "parallelize"].includes(k))
      throw refused(400, `unknown field \`workers.${k}\`: worker settings have models, efforts, byCard, ask and parallelize`);
  let models = base ? [...base.models] : [];
  /** @type {Record<string, string>} */
  let efforts = base ? { ...base.efforts } : {};
  if (w.models !== undefined) {
    const parsed = modelsOf(w.models, { lookup });
    models = parsed.list;
    efforts = parsed.efforts;
  }
  if (w.efforts !== undefined) {
    const rawEfforts = lenient ? storedEfforts(w.efforts) : w.efforts;
    efforts = w.models !== undefined ? { ...efforts, ...effortsOf(rawEfforts, models) } : effortsOf(rawEfforts, models);
  }
  /** @type {Record<string, ReturnType<typeof poolKept>>} */
  let byCard = base ? Object.fromEntries(Object.entries(base.byCard).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))])) : {};
  if (w.byCard === null) {
    byCard = {};
  } else if (w.byCard !== undefined) {
    if (typeof w.byCard !== "object" || Array.isArray(w.byCard)) throw refused(400, "workers.byCard must be { tag: [{ model, effort?, codexSpeed? }] }: the models each worker runs on, in order.");
    /** @type {Record<string, unknown>} */
    const normalized = {};
    for (const [rawTag, rows] of Object.entries(w.byCard)) {
      const t = String(rawTag).trim().replace(/^@/, "").toLowerCase();
      if (Object.hasOwn(normalized, t)) throw refused(400, `workers.byCard names \`@${t}\` twice.`);
      normalized[t] = rows;
    }
    const problem = byCardProblem(normalized);
    if (problem) throw refused(400, `workers.byCard ${problem}.`);
    byCard = {};
    for (const [t, rows] of Object.entries(normalized)) {
      if (selfTag && t === selfTag) {
        if (lenient) {
          onPrune?.(t);
          continue;
        }
        throw refused(400, "An orchestrator cannot list itself under workers.byCard.");
      }
      const keptRows = poolKept(rows);
      for (const r of keptRows) {
        if (isMetaModelRef(poolName(r.model), lookup)) throw refused(400, "An orchestrator cannot be used as a worker model: pick a provider or coding-agent model.");
      }
      if (lookup) {
        const card = lookup(t);
        if (!card && !lenient) throw refused(400, `There is no worker agent \`@${t}\` for workers.byCard.`);
        if (card?.meta) {
          if (lenient) {
            onPrune?.(t);
            continue;
          }
          throw refused(400, `${card.name} (\`@${card.tag}\`) is an orchestrator and cannot be run as a worker.`);
        }
      }
      byCard[t] = keptRows;
    }
  }
  /** @type {string[] | null} */
  let ask = base ? (base.ask ? [...base.ask] : null) : null;
  if (w.ask === null) {
    ask = null;
  } else if (w.ask !== undefined) {
    if (!Array.isArray(w.ask) || !w.ask.every((s) => typeof s === "string")) throw refused(400, "workers.ask must be a list of worker agent tags, or null for the chat default.");
    ask = [];
    for (const raw of w.ask) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const t = cardTag(trimmed);
      if (!t) throw refused(400, `\`${trimmed}\` is not a valid worker agent tag for workers.ask.`);
      if (selfTag && t === selfTag) {
        if (lenient) {
          onPrune?.(t);
          continue;
        }
        throw refused(400, "An orchestrator cannot include itself in workers.ask.");
      }
      if (ask.includes(t)) continue;
      if (lookup) {
        const card = lookup(t);
        if (!card && !lenient) throw refused(400, `There is no worker agent \`@${t}\` for workers.ask.`);
        if (card?.meta) {
          if (lenient) {
            onPrune?.(t);
            continue;
          }
          throw refused(400, `${card.name} (\`@${card.tag}\`) is an orchestrator and cannot be asked as a worker.`);
        }
      }
      ask.push(t);
    }
  }
  if (w.parallelize !== undefined && typeof w.parallelize !== "boolean") throw refused(400, "workers.parallelize must be true or false.");
  const parallelize = w.parallelize !== undefined ? w.parallelize : base ? base.parallelize === true : false;
  return { models, efforts, byCard, ask, parallelize };
}

/** What a card's fields are, as a save that meets one it does not know says them. */
const CARD_FIELDS_WORDS = "an agent has a tag, a name, goodFor, thinks, may, models, sees, mayRun, toolsOff, skills, meta and workers";

/**
 * The fields of a card a save takes, read and checked, each only when given; `allowed` names any other field the caller
 * reads itself. An unknown field is refused by name.
 * @param {any} input @param {(list: readonly string[]) => string | null} runsProblem @param {string[]} [allowed]
 * @param {{ selfTag?: string, lookup?: ((tag: string) => AgentCard | null | undefined) | null, lenient?: boolean, workersBase?: CardWorkers | null, onPrune?: ((ref: string) => void) | null, named?: ((name: string) => string | null) | null, skillsHeld?: readonly CardSkill[] }} [opts]
 * `model` is read as a list of one: a card's models are `models`, first choice first.
 * `efforts`, each model's as the file keeps it, rides with its models: models given anew bring their own.
 * `named` and `skillsHeld`: how its skills are checked (`skillsOf`).
 * @returns {{ tag?: string, name?: string, goodFor?: string, thinks?: string, may?: typeof CARD_MAY[number], models?: string[], efforts?: Record<string, string>, sees?: CardSees, mayRun?: string[], toolsOff?: (typeof CARD_TOOLS[number])[], skills?: CardSkill[], meta?: boolean, workers?: CardWorkers | null }}
 */
function fieldsOf(input, runsProblem, allowed = [], opts = {}) {
  for (const k of Object.keys(input || {}))
    if (!["tag", "name", "goodFor", "thinks", "may", "model", "models", "efforts", "sees", "mayRun", "toolsOff", "skills", "meta", "workers", ...allowed].includes(k))
      throw refused(400, `unknown field \`${k}\`: ${CARD_FIELDS_WORDS}`);
  /** @type {ReturnType<typeof fieldsOf>} */
  const out = {};
  if (input.tag !== undefined) out.tag = tagOf(input.tag);
  if (input.name !== undefined) out.name = lineOf(input.name, "a name", NAME_MAX);
  if (input.goodFor !== undefined) out.goodFor = lineOf(input.goodFor, 'a "good for" line', GOOD_FOR_MAX);
  if (input.thinks !== undefined) {
    if (typeof input.thinks !== "string") throw refused(400, `How an agent thinks is text: up to ${count(THINKS_MAX)} characters.`);
    const t = input.thinks.trim();
    if (t.length > THINKS_MAX) throw refused(400, `How an agent thinks is up to ${count(THINKS_MAX)} characters (this has ${count(t.length)}).`);
    out.thinks = t;
  }
  if (input.may !== undefined) {
    if (!CARD_MAY.includes(input.may)) throw refused(400, `may must be one of ${CARD_MAY.join(", ")}: read only, run in its own copy with nothing kept, or edit in its own copy.`);
    out.may = input.may;
  }
  if (input.model !== undefined && input.models !== undefined) throw refused(400, "Give an agent's models (first choice first) or one model, not both.");
  if (input.model !== undefined) {
    const m = modelNamed(input.model);
    if (m === null) throw refused(400, "model must be a model's name on one line, or null for the session's own.");
    ({ list: out.models, efforts: out.efforts } = modelsOf(m ? [m] : [], { lookup: opts.lookup }));
  }
  if (input.models !== undefined) ({ list: out.models, efforts: out.efforts } = modelsOf(input.models, { lookup: opts.lookup }));
  if (input.efforts !== undefined) out.efforts = { ...out.efforts, ...effortsOf(input.efforts, out.models) };
  if (input.sees !== undefined) out.sees = seesOf(input.sees);
  if (input.mayRun !== undefined) out.mayRun = runsOf(input.mayRun, runsProblem);
  if (input.toolsOff !== undefined) out.toolsOff = toolsOffOf(input.toolsOff);
  if (input.skills !== undefined) out.skills = skillsOf(input.skills, { named: opts.named, held: opts.skillsHeld });
  if (input.meta !== undefined) {
    if (typeof input.meta !== "boolean") throw refused(400, "meta must be true or false: whether this agent is an orchestrator.");
    out.meta = input.meta;
  }
  if (input.workers !== undefined) out.workers = workersOf(input.workers, { selfTag: opts.selfTag || out.tag || "", lookup: opts.lookup, lenient: opts.lenient, base: opts.workersBase ?? null, onPrune: opts.onPrune ?? null });
  return out;
}

/** A copy nobody can change the store through. @param {AgentCard} c @returns {AgentCard} */
const copyOf = (c) => ({ ...c, models: [...c.models], efforts: { ...(c.efforts || {}) }, sees: { ...c.sees }, mayRun: [...c.mayRun], toolsOff: [...(c.toolsOff || [])], skills: (c.skills || []).map((s) => ({ ...s })), meta: c.meta === true, workers: cloneWorkers(c.workers), ...(c.set ? { set: [...c.set] } : {}), ...(c.ships ? { ships: structuredClone(c.ships) } : {}), ...(c.moved ? { moved: [...c.moved] } : {}) });

/**
 * What a card must be as a whole, past each field's own check: one that only reads runs no commands of its own — it
 * has no copy to run them in; and only an orchestrator (`meta: true`) holds worker settings (`workers`). Where it is
 * listed asks nothing of it (U13-D1).
 * @param {{ name: string, may: string, mayRun: readonly string[], meta?: boolean, workers?: CardWorkers | null, shipped?: boolean }} c
 */
function whole(c) {
  if (c.may === "read" && c.mayRun.length)
    throw refused(400, `${c.name} only reads, so it runs no commands of its own: they run in its own copy of the project. Let it run in its own copy, or leave its commands out.`);
  if (!c.meta && c.workers !== null && c.workers !== undefined)
    throw refused(400, c.shipped ? `${c.name} is a worker agent, not an orchestrator: leave workers out.` : `${c.name} is a worker agent, not an orchestrator: set meta: true to hold worker settings, or leave workers out.`);
}

/**
 * @param {{ dataDir: string | null, log?: (level: string, msg: string) => void, now?: () => number,
 *   runsProblem?: (list: readonly string[]) => string | null, plugins?: () => AgentCard[], skillNamed?: ((name: string) => string | null) | null }} o
 *   `runsProblem`: why a card's commands cannot be saved, in words, or null (grants.js `cardRunsProblem`)
 *   `plugins`: the agents the plugins installed bring (HarnessV4_SpacesPlugins_Plan B3), each `<plugin>:<name>`, after
 *   yours — read, never saved here
 *   `skillNamed`: the Library's own name for a skill, or null where it holds none (app/skill-store.js `named`): what a
 *   save checks a skill added to a card with; none — names kept as given
 */
export function createAgentCardStore({ dataDir, log = () => {}, now = () => Date.now(), runsProblem = () => null, plugins = () => [], skillNamed = null }) {
  const file = dataDir ? join(dataDir, AGENT_CARDS_FILE) : null;
  /** @type {AgentCard[]} */
  const shipped = Object.keys(SHIPPED_CARDS).map((tag) => /** @type {AgentCard} */ (shippedCard(tag)));
  /** Your cards by tag. @type {Map<string, AgentCard>} */
  let saved = new Map();
  /** What of each shipped card is set in place, by tag. @type {Map<string, ShippedSet>} */
  let over = new Map();
  /**
   * Your cards the file holds that cannot be used now — one under a tag a shipped card holds, say, or one a save would
   * refuse — by tag: each written back as it was saved at every save, until you delete it or save a card under its tag.
   * Nothing reads one as another card. @type {Map<string, { raw: unknown, name: string, why: string }>}
   */
  let kept = new Map();
  /**
   * The tags whose chats are held to reading with no card under them (agent/turn.js `metaReadOnly`: a chat that ran as a
   * read-only orchestrator gone from Library only reads): a read-only orchestrator of yours deleted, by tag. A card
   * made again under one that does not hold to reading lifts that hold — the person's press (http/admin/agents.js) —, and
   * any card made under it ends the mark. Kept in the file, so a restart between the delete and the card made again
   * holds it too. @type {Set<string>}
   */
  let holds = new Set();
  /** Whether a card's fields hold the chats that run as it to reading (core/meta-words.js `holdsToReading`). @param {{ meta?: unknown, may?: unknown }} c */
  const readsOnly = (c) => c.meta === true && c.may === "read";
  /**
   * What was set in place on the shipped teams' Leads, which went with Teams (core/legacy-teams.js `LEGACY_LEADS`): read
   * as none, and written back at every save as the file held it, so a move to orchestrators that has not kept it yet
   * reads it on the start that tries again (app/teams-moved.js `keepTeamsBefore`) — and an older Filament reads it as
   * it was. @type {Record<string, unknown>}
   */
  let leadSets = {};
  /**
   * Why a card the file holds cannot be used now, in words that say what to do. @param {string} tag @param {unknown} c
   * @param {unknown} e  what reading it threw
   */
  const keptWhy = (tag, c, e) => {
    if (Object.hasOwn(SHIPPED_CARDS, tag)) return `${SHIPPED_CARDS[/** @type {keyof typeof SHIPPED_CARDS} */ (tag)].name} ships under \`@${tag}\` now: make your card again under another tag`;
    if (cardTag(tag) !== tag) return `\`${tag}\` is no agent's tag: make your card again under one — 2 to 24 letters, digits and dashes, starting with a letter`;
    if (!c || typeof c !== "object" || Array.isArray(c)) return "it is no agent's card";
    return String(/** @type {any} */ (e)?.message || e).replace(/\.$/, "");
  };
  /**
   * A kept card's fields as an editor opens them for a card made again from it: each as saved where a save takes it,
   * else as a new card has it. @param {unknown} raw
   */
  const keptFields = (raw) => {
    const o = /** @type {Record<string, any>} */ (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {});
    /** @param {string} k @param {unknown} v @param {any} or */
    const read = (k, v, or) => {
      try {
        return /** @type {Record<string, any>} */ (fieldsOf({ [k]: v }, runsProblem))[k] ?? or;
      } catch {
        return or;
      }
    };
    return {
      name: read("name", o.name, ""),
      goodFor: read("goodFor", o.goodFor, ""),
      thinks: read("thinks", o.thinks ?? "", ""),
      may: read("may", o.may ?? "read", "read"),
      models: read("models", Array.isArray(o.models) ? o.models : o.model ? [o.model] : [], []),
      efforts: read("efforts", storedEfforts(o.efforts ?? {}), {}),
      sees: read("sees", storedSees(o.sees), { ...APART_SEES }),
      mayRun: read("mayRun", o.mayRun ?? [], []),
      toolsOff: read("toolsOff", o.toolsOff ?? [], []),
      skills: read("skills", storedSkills(o.skills ?? []), []),
      meta: read("meta", o.meta ?? false, false),
      workers: read("workers", o.workers ?? null, null),
    };
  };
  /** The kept cards but `tag`. @param {string} tag */
  const keptBut = (tag) => new Map([...kept].filter(([t]) => t !== tag));
  /** The held tags but `tag`, where a card is made under it. @param {string} tag */
  const holdsBut = (tag) => new Set([...holds].filter((t) => t !== tag));

  /** A shipped card as it stands: as it ships, with what is set in place on top. @param {AgentCard} c @returns {AgentCard} */
  const asSet = (c) => {
    const o = over.get(c.tag);
    return o ? dressed(c, o) : c;
  };
  /** The plugins' agents, each with a plugin's tag; none where they cannot be read. @returns {AgentCard[]} */
  const brought = () => {
    try {
      return plugins().filter((c) => !!c.plugin && PLUGIN_TAG_RE.test(c.tag));
    } catch (/** @type {any} */ e) {
      log("warn", `agents: the plugins' agents could not be read (${e?.message || e})`);
      return [];
    }
  };
  /** Every card: the shipped ones in their order, then yours by name, then the plugins'. */
  const all = () => [...shipped.map(asSet), ...[...saved.values()].sort((a, b) => a.name.localeCompare(b.name)), ...brought()];
  /** @param {string} tag */
  const byTag = (tag) => all().find((c) => c.tag === tag) || null;
  /** @param {AgentCard} c */
  const taken = (c) => refused(400, `\`@${c.tag}\` is taken by ${c.name}${c.shipped ? " (shipped)" : ""} — pick another tag.`);

  if (file)
    try {
      // One of another build's version is set aside first, never saved over (r-itself, 11-12; services/store-files.js).
      const raw = readStoreFile(file, STORE_FILES.agents, (level, msg) => log(level, `agents: ${msg}`), { now });
      if (raw?.version !== 1) throw new Error("it is not a version 1 agents file");
      const agents = raw.agents && typeof raw.agents === "object" && !Array.isArray(raw.agents) ? raw.agents : {};
      holds = new Set((Array.isArray(raw.holds) ? raw.holds : []).filter((/** @type {unknown} */ t) => typeof t === "string" && TAG_RE.test(t)));
      /** @type {string[]} */
      const skipped = [];
      for (const [tag, c] of Object.entries(agents))
        try {
          if (cardTag(tag) !== tag || !c || typeof c !== "object" || byTag(tag)) throw new Error(tag);
          const meta = c.meta === true;
          const f = fieldsOf(
            { tag, name: c.name, goodFor: c.goodFor, thinks: c.thinks ?? "", may: c.may ?? "read", models: Array.isArray(c.models) ? c.models : c.model ? [c.model] : [], efforts: storedEfforts(c.efforts ?? {}), sees: storedSees(c.sees), mayRun: c.mayRun ?? [], toolsOff: c.toolsOff ?? [], skills: storedSkills(c.skills ?? []), ...(c.meta !== undefined ? { meta: c.meta } : {}), ...(c.workers !== undefined ? { workers: c.workers } : {}) },
            runsProblem,
            [],
            // Pass 1 loads without cross-card lookup so load results never depend on JSON key order; pass 2 prunes bad refs.
            { selfTag: tag, lookup: null, lenient: true, onPrune: (ref) => log("warn", `agents: pruned invalid worker reference \`@${ref}\` from orchestrator \`@${tag}\``) },
          );
          const workers = f.workers !== undefined ? (meta ? f.workers ?? defaultWorkers() : f.workers) : meta ? defaultWorkers() : null;
          whole({ name: String(f.name), may: String(f.may), mayRun: f.mayRun ?? [], meta, workers });
          saved.set(tag, withModel({
            tag,
            name: /** @type {string} */ (f.name),
            goodFor: /** @type {string} */ (f.goodFor),
            thinks: /** @type {string} */ (f.thinks),
            may: /** @type {typeof CARD_MAY[number]} */ (f.may),
            models: f.models ?? [],
            efforts: f.efforts ?? {},
            sees: /** @type {CardSees} */ (f.sees),
            mayRun: f.mayRun ?? [],
            toolsOff: f.toolsOff ?? [],
            skills: f.skills ?? [],
            meta,
            workers,
            shipped: false,
            from: typeof c.from === "string" ? c.from : null,
            createdAt: Number(c.createdAt) || 0,
            updatedAt: Number(c.updatedAt) || 0,
          }));
        } catch (e) {
          kept.set(tag, { raw: c, name: typeof c?.name === "string" && c.name.trim() ? c.name.trim().slice(0, NAME_MAX) : tag, why: keptWhy(tag, c, e) });
        }
      // Second pass once every saved card is loaded: prune any stale or recursive worker reference (meta) from
      // hand-edited orchestrators so recursion cannot sneak in across JSON key order; and, from every card, a model that
      // names an orchestrator (`@<tag>` of one loaded after it), which a save refuses (the review of 12-07).
      /** @param {string} m */
      const metaRef = (m) => isMetaModelRef(m, byTag);
      for (const [tag, c] of saved) {
        const models = c.models.filter((m) => !metaRef(m));
        const wModels = c.workers ? c.workers.models.filter((m) => !metaRef(m)) : null;
        const byCard = c.workers ? Object.fromEntries(Object.entries(c.workers.byCard).map(([t, rows]) => [t, rows.filter((r) => !metaRef(r.model))]).filter(([, rows]) => rows.length)) : null;
        const gone = [...c.models, ...(c.workers?.models || []), ...Object.values(c.workers?.byCard || {}).flat().map((r) => r.model)].filter(metaRef);
        if (gone.length) {
          const keep = (/** @type {Record<string, string> | undefined} */ e, /** @type {string[]} */ list) => Object.fromEntries(Object.entries(e || {}).filter(([m]) => list.includes(m)));
          const workers = c.workers && wModels && byCard ? { ...c.workers, models: wModels, efforts: keep(c.workers.efforts, wModels), byCard } : c.workers;
          saved.set(tag, withModel({ ...c, models, efforts: keep(c.efforts, models), workers }));
          log("warn", `agents: pruned ${[...new Set(gone)].map((m) => `\`${m}\``).join(", ")} from \`@${tag}\`'s models: an orchestrator is no model`);
        }
      }
      for (const [tag, c] of saved) {
        if (!c.meta || !c.workers) continue;
        let w = c.workers;
        for (const ref of [...new Set([...(w.ask || []), ...Object.keys(w.byCard)])]) {
          const target = byTag(ref);
          if (ref === tag || target?.meta) {
            const nextW = pruneWorker(w, ref);
            if (nextW) {
              w = nextW;
              log("warn", `agents: pruned invalid worker reference \`@${ref}\` from orchestrator \`@${tag}\``);
            }
          }
        }
        if (w !== c.workers) saved.set(tag, { ...c, workers: w });
      }
      // What is set in place on the shipped cards: each field read as a save checks it — one that fails is skipped and
      // named, the rest kept (SA1 case 18) — then the card as a whole: a level its commands do not fit is put back, with
      // them. A start set in place is read as none: agents no longer start by themselves (the owner's word of 11-05).
      const sets = raw.shipped && typeof raw.shipped === "object" && !Array.isArray(raw.shipped) ? raw.shipped : {};
      for (const [tag, o] of Object.entries(sets)) {
        // The two that started by themselves went with that way of starting: what was set on them goes unsaid. So did the
        // shipped teams' own Leads with Teams: what was set on them moves onto orchestrators (app/teams-moved.js), and
        // is kept as it was read (`leadSets`).
        if (Object.values(LEGACY_LEADS).includes(tag)) {
          leadSets[tag] = o;
          continue;
        }
        if (tag === "explainer" || tag === "watcher") continue;
        if (!Object.hasOwn(SHIPPED_CARDS, tag) || !o || typeof o !== "object" || Array.isArray(o)) {
          skipped.push(`${tag} (set in place)`);
          continue;
        }
        const base = /** @type {AgentCard} */ (shippedCard(tag));
        /** @type {ShippedSet} */
        const cur = {};
        /** @type {string[]} */
        const bad = [];
        for (const [k, v] of Object.entries(o)) {
          if (k === "was" || k === "starts") continue;
          try {
            if (!SHIPPED_SETS.includes(/** @type {any} */ (k))) throw new Error(k);
            const val = /** @type {any} */ (
              fieldsOf(
                { [k]: k === "sees" ? storedSees(v) : k === "efforts" ? storedEfforts(v) : k === "skills" ? storedSkills(v) : v },
                runsProblem,
                [],
                { selfTag: tag, lookup: byTag, lenient: true, onPrune: (ref) => log("warn", `agents: pruned invalid worker reference \`@${ref}\` from orchestrator \`@${tag}\``) },
              )
            )[k];
            if (!same(val, /** @type {any} */ (base)[k])) cur[/** @type {typeof SHIPPED_SETS[number]} */ (k)] = val;
          } catch {
            bad.push(k);
          }
        }
        // Check each whole-card invariant independently so one invalid field never discards an unrelated valid override.
        if (!base.meta && cur.workers !== undefined) {
          delete cur.workers;
          bad.push("workers");
        }
        const checked = dressed(base, cur);
        if (checked.may === "read" && checked.mayRun.length) {
          for (const k of /** @type {const} */ (["may", "mayRun"]))
            if (cur[k] !== undefined) {
              delete cur[k];
              bad.push(k);
            }
        }
        const was = o.was && typeof o.was === "object" && !Array.isArray(o.was) ? o.was : {};
        cur.was = Object.fromEntries(Object.entries(was).filter(([k, h]) => cur[/** @type {typeof SHIPPED_SETS[number]} */ (k)] !== undefined && typeof h === "string"));
        if (bad.length) skipped.push(`${tag} (set in place: ${bad.join(", ")})`);
        if (SHIPPED_SETS.some((k) => cur[k] !== undefined)) over.set(tag, cur);
      }
      if (kept.size)
        log("warn", `agents: ${kept.size === 1 ? "an agent" : `${kept.size} agents`} of yours in ${AGENT_CARDS_FILE} cannot be used now, kept as saved until you delete ${kept.size === 1 ? "it" : "them"} or make ${kept.size === 1 ? "it" : "them"} again — Library › Agents says why: ${[...kept.keys()].join(", ")}`);
      if (skipped.length)
        log("warn", `agents: ${skipped.length} agent${skipped.length === 1 ? "" : "s"} in ${AGENT_CARDS_FILE} could not be read and ${skipped.length === 1 ? "was" : "were"} skipped: ${skipped.join(", ")}`);
    } catch (/** @type {any} */ e) {
      saved = new Map();
      over = new Map();
      kept = new Map();
      holds = new Set();
      leadSets = {};
      if (e?.code !== "ENOENT") log("warn", `agents: ${AGENT_CARDS_FILE} could not be read (${e.message}); starting with no saved agents`);
    }

  /**
   * Write `next` as the file, with what is set on the shipped cards (`sets`), your cards kept as saved (`nextKept`) and
   * the tags that hold their chats to reading (`nextHolds`), then make them the store's: a save the disk refuses changes
   * nothing.
   * @param {Map<string, AgentCard>} next @param {Map<string, ShippedSet>} [sets] @param {typeof kept} [nextKept] @param {Set<string>} [nextHolds]
   */
  const commit = (next, sets = over, nextKept = kept, nextHolds = holds) => {
    if (file) {
      mkdirSync(join(file, ".."), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      // The file holds nothing the store adds itself, and the tools it goes without and the skills it carries only where
      // it has one. A card kept goes back as it was read.
      const agents = Object.fromEntries([
        ...[...nextKept].map(([tag, k]) => [tag, k.raw]),
        ...[...next.values()].map(({ tag, shipped: _s, set: _set, toolsOff, skills, efforts, meta, workers, ...c }) => [
          tag,
          { ...c, ...(efforts && Object.keys(efforts).length ? { efforts } : {}), ...(toolsOff?.length ? { toolsOff } : {}), ...(skills?.length ? { skills } : {}), ...(meta ? { meta: true, ...(workers ? { workers } : {}) } : {}) },
        ]),
      ]);
      try {
        const shippedSets = { ...leadSets, ...Object.fromEntries(sets) };
        writeFileSync(tmp, JSON.stringify({ version: 1, agents, ...(Object.keys(shippedSets).length ? { shipped: shippedSets } : {}), ...(nextHolds.size ? { holds: [...nextHolds] } : {}) }, null, 2), { flush: true });
        renameSync(tmp, file);
      } catch (e) {
        tryRemoveFileSync(tmp);
        throw e;
      }
    }
    saved = next;
    over = sets;
    kept = nextKept;
    holds = nextHolds;
  };
  /** A saved card by tag, or the refusal: a shipped one cannot be `verb`, and an unknown one is not there. @param {string} tag @param {string} verb */
  const yours = (tag, verb) => {
    const t = String(tag ?? "");
    if (Object.hasOwn(SHIPPED_CARDS, t)) throw refused(403, `\`@${t}\` is a shipped agent: it cannot be ${verb}.`);
    const from = PLUGIN_TAG_RE.test(t) ? brought().find((x) => x.tag === t) : null;
    if (from) throw refused(403, `\`@${t}\` comes with the plugin ${from.plugin}: it cannot be ${verb} here — make a copy of it to change it, or uninstall its plugin.`);
    const c = saved.get(t);
    if (!c) throw refused(404, `There is no agent \`@${t}\`.`);
    return c;
  };
  /**
   * Set a shipped card's fields in place (SA1): every one but its tag, each only when given. A field given null is put
   * back as it ships (`model: null` its models), and `reset: true` puts back every one first; a field set to what the
   * card ships with is as it ships. A field set anew keeps the hash of what the card ships as now (`was`): Filament's
   * later words for it are then told apart. A card with nothing of its own left drops out of the file. Checked as a whole
   * as yours are. `dry`: the card it would make, nothing saved. @param {string} tag @param {any} input @param {boolean} [dry]
   */
  const setShipped = (tag, input, dry = false) => {
    const base = /** @type {AgentCard} */ (shippedCard(tag));
    const { reset, ...given } = input;
    if (reset !== undefined && reset !== true) throw refused(400, "reset is true, or left out: true puts every field back as the agent ships.");
    // Its models put back as it ships take their efforts with them.
    const back = Object.keys(given).filter((k) => given[k] === null).flatMap((k) => (k === "model" || k === "models" ? ["models", "efforts"] : [k]));
    for (const k of back)
      if (!SHIPPED_SETS.includes(/** @type {any} */ (k)))
        throw refused(
          400,
          k === "tag"
            ? `An agent's tag does not change (\`@${tag}\`).`
            : k === "meta"
              ? `A shipped agent cannot switch between worker and orchestrator (\`@${tag}\`).`
              : `unknown field \`${k}\`: ${CARD_FIELDS_WORDS}`,
        );
    const was0 = reset ? {} : over.get(tag) || {};
    const workersBase = back.includes("workers") ? base.workers : (was0.workers ?? base.workers);
    const skillsHeld = over.get(tag)?.skills ?? base.skills;
    const f = /** @type {Record<string, any>} */ (fieldsOf(Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null)), runsProblem, [], { selfTag: tag, lookup: byTag, workersBase, named: skillNamed, skillsHeld }));
    if (f.tag !== undefined && f.tag !== tag) throw refused(400, `An agent's tag does not change (\`@${tag}\`): make a copy under the new tag.`);
    if (f.meta !== undefined && f.meta !== base.meta) throw refused(400, `A shipped agent cannot switch between worker and orchestrator (\`@${tag}\`): make a copy instead.`);
    /** @type {ShippedSet} */
    const cur = Object.fromEntries(SHIPPED_SETS.filter((k) => was0[k] !== undefined && !back.includes(k)).map((k) => [k, was0[k]]));
    /** @type {Record<string, string>} */
    const was = Object.fromEntries(Object.entries(was0.was || {}).filter(([k]) => cur[/** @type {typeof SHIPPED_SETS[number]} */ (k)] !== undefined));
    for (const k of SHIPPED_SETS) {
      if (f[k] === undefined) continue;
      if (same(f[k], /** @type {any} */ (base)[k])) {
        delete cur[k];
        delete was[k];
      } else {
        if (!same(f[k], cur[k])) was[k] = hashOf(/** @type {any} */ (base)[k]);
        cur[k] = f[k];
      }
    }
    for (const k of SHIPPED_SETS) if (cur[k] !== undefined) was[k] ??= hashOf(/** @type {any} */ (base)[k]);
    const card = dressed(base, cur);
    whole(card);
    if (dry) return copyOf(card);
    const next = new Map(over);
    if (SHIPPED_SETS.some((k) => cur[k] !== undefined)) next.set(tag, { ...cur, was });
    else next.delete(tag);
    commit(saved, next);
    return copyOf(/** @type {AgentCard} */ (byTag(tag)));
  };
  /** The card a text names by its tag, a leading `@` or capitals aside. @param {unknown} text @returns {AgentCard | null} */
  const find = (text) => {
    const t = cardTag(text);
    const c = t ? byTag(t) : null;
    return c ? copyOf(c) : null;
  };

  /** Orchestrators that currently list `tag` in `workers.ask` or `workers.byCard`. @param {string} tag */
  const usedAsWorkerBy = (tag) =>
    all().filter((c) => c.meta && c.tag !== tag && c.workers && ((Array.isArray(c.workers.ask) && c.workers.ask.includes(tag)) || Object.hasOwn(c.workers.byCard, tag)));
  /**
   * Prune `tag` from every saved and shipped orchestrator's `workers.ask` and `workers.byCard`, returning updated maps.
   * @param {string} tag @param {Map<string, AgentCard>} savedMap @param {Map<string, ShippedSet>} overMap @param {number} at
   */
  const prunedMaps = (tag, savedMap, overMap, at) => {
    /** @type {Map<string, AgentCard>} */
    const next = new Map();
    for (const [t, c] of savedMap) {
      if (t === tag) continue;
      const pruned = c.meta ? pruneWorker(c.workers, tag) : null;
      next.set(t, pruned ? { ...c, workers: pruned, updatedAt: at } : c);
    }
    /** @type {Map<string, ShippedSet>} */
    const nextOver = new Map(overMap);
    for (const [t, o] of overMap) {
      const pruned = pruneWorker(o.workers, tag);
      if (!pruned) continue;
      const base = shippedCard(t);
      const setNext = { ...o, ...(o.was ? { was: { ...o.was } } : {}) };
      if (same(pruned, base?.workers)) {
        delete setNext.workers;
        if (setNext.was) delete setNext.was.workers;
      } else {
        setNext.workers = pruned;
      }
      if (SHIPPED_SETS.some((field) => setNext[field] !== undefined)) nextOver.set(t, setNext);
      else nextOver.delete(t);
    }
    return { next, nextOver };
  };

  return {
    /** Every card: the shipped ones in their order, then yours by name. */
    list: () => all().map(copyOf),
    find,
    /**
     * A card's place: the shipped card it is, or was copied from, however many copies back — what makes a copy of
     * Reviewer a reviewer (HarnessV4_Tasks E15 step 6, AG-172). Null for a card written from nothing.
     * @param {unknown} tag @returns {string | null}
     */
    place(tag) {
      /** @type {Set<string>} */
      const seen = new Set();
      for (let c = byTag(String(cardTag(tag) ?? "")); c && !seen.has(c.tag); c = c.from ? byTag(c.from) : null) {
        if (c.shipped) return c.tag;
        seen.add(c.tag);
      }
      return null;
    },
    /**
     * Save a new card, or a copy of one (`from`, a card's tag): the source's fields under the new tag, with what the
     * input says on top. A copy needs its own tag: a tag is what you type, so Filament invents none. `dry`: the card it
     * would make, checked as the save checks it, nothing saved (the press a save asks for weighs it: http/admin/agents.js).
     * @param {any} input @param {{ dry?: boolean }} [o]
     */
    create(input, { dry = false } = {}) {
      const src = input?.from !== undefined ? find(input.from) : null;
      if (input?.from !== undefined && !src) throw refused(404, `There is no agent \`${String(input.from)}\` to copy.`);
      const f = fieldsOf(input || {}, runsProblem, ["from"], { selfTag: cardTag(input?.tag) || "", lookup: byTag, workersBase: src?.workers ?? null, named: skillNamed, skillsHeld: src?.skills ?? [] });
      if (!f.tag) throw refused(400, src ? `A copy of ${src.name} needs a tag of its own: what you will type after @.` : "An agent needs a tag: what you type after @ — 2 to 24 letters, digits and dashes, starting with a letter.");
      const other = byTag(f.tag);
      if (other) throw taken(other);
      const name = f.name ?? src?.name;
      if (!name) throw refused(400, `An agent needs a name: up to ${NAME_MAX} characters, on one line.`);
      const goodFor = f.goodFor ?? src?.goodFor;
      if (!goodFor) throw refused(400, `An agent needs a "good for" line: what to ask it, in up to ${GOOD_FOR_MAX} characters.`);
      const meta = f.meta ?? src?.meta ?? false;
      if (meta) {
        const users = usedAsWorkerBy(f.tag);
        if (users.length) throw refused(400, `${users.map((u) => `${u.name} (\`@${u.tag}\`)`).join(", ")} lists \`@${f.tag}\` as a worker: remove it from that orchestrator's worker settings before creating an orchestrator under \`@${f.tag}\`.`);
      }
      const workers = f.workers !== undefined ? (meta ? f.workers ?? defaultWorkers() : f.workers) : meta ? cloneWorkers(src?.workers) ?? defaultWorkers() : null;
      const at = now();
      /** @type {AgentCard} */
      const card = {
        tag: f.tag,
        name,
        goodFor,
        // A plugin's agent may think in more words than a card you save keeps: its copy keeps what a card holds.
        thinks: f.thinks ?? (src?.plugin ? src.thinks.slice(0, THINKS_MAX) : src?.thinks) ?? "",
        // An orchestrator made from nothing leads work that changes files, as Library's New orchestrator… starts it; a
        // worker agent made from nothing only reads.
        may: f.may ?? src?.may ?? (meta ? "edit" : "read"),
        models: f.models ?? (src ? [...src.models] : []),
        model: null,
        efforts: f.efforts ?? (src ? { ...(src.efforts || {}) } : {}),
        sees: f.sees ?? (src ? { ...src.sees } : { ...APART_SEES }),
        mayRun: f.mayRun ?? (src ? [...src.mayRun] : []),
        toolsOff: f.toolsOff ?? (src ? [...src.toolsOff] : []),
        skills: f.skills ?? (src?.skills || []).map((s) => ({ ...s })),
        meta,
        workers,
        shipped: false,
        from: src ? src.tag : null,
        createdAt: at,
        updatedAt: at,
      };
      card.model = card.models[0] ?? null;
      whole(card);
      if (dry) return copyOf(card);
      // A card kept under its tag gives way to it, and the chats a read-only orchestrator gone left held run as it now.
      commit(new Map([...saved, [card.tag, card]]), over, keptBut(card.tag), holdsBut(card.tag));
      return copyOf(card);
    },
    /**
     * Whether a card made under `tag` that does not hold to reading lifts a hold to reading its chats are under (`holds`):
     * a read-only orchestrator of yours deleted, or one kept that cannot be used now, with no card under its tag.
     * @param {string} tag
     */
    liftsHold(tag) {
      const t = String(tag ?? "");
      const k = kept.get(t);
      return !byTag(t) && (holds.has(t) || (!!k && readsOnly(keptFields(k.raw))));
    },
    /**
     * Edit a card you saved: each field only when given. Its tag stays — records name it so. `dry`: the card it would
     * make, checked as the save checks it, nothing saved.
     * @param {string} tag @param {any} input @param {{ dry?: boolean }} [o]
     */
    update(tag, input, { dry = false } = {}) {
      if (Object.hasOwn(SHIPPED_CARDS, String(tag ?? ""))) return setShipped(String(tag), input || {}, dry);
      const cur = yours(tag, "edited");
      const f = fieldsOf(input || {}, runsProblem, [], { selfTag: cur.tag, lookup: byTag, workersBase: cur.workers, named: skillNamed, skillsHeld: cur.skills });
      if (f.tag !== undefined && f.tag !== cur.tag) throw refused(400, `An agent's tag does not change (\`@${cur.tag}\`): make a copy under the new tag, and delete this one.`);
      const { tag: _t, ...rest } = f;
      // Efforts given alone hold for the models the card names.
      if (rest.efforts && !rest.models) rest.efforts = Object.fromEntries(Object.entries(rest.efforts).filter(([m]) => cur.models.includes(m)));
      const nextMeta = rest.meta !== undefined ? rest.meta : cur.meta;
      if (!cur.meta && nextMeta) {
        const users = usedAsWorkerBy(cur.tag);
        if (users.length) throw refused(400, `${users.map((u) => `${u.name} (\`@${u.tag}\`)`).join(", ")} uses \`@${cur.tag}\` as a worker: remove it from that orchestrator's worker settings before turning it into an orchestrator.`);
        if (rest.workers === undefined) rest.workers = defaultWorkers();
      } else if (cur.meta && !nextMeta && rest.workers === undefined) {
        rest.workers = null;
      }
      if (nextMeta && rest.workers === null) rest.workers = defaultWorkers();
      /** @type {AgentCard} */
      const card = withModel({ ...cur, ...rest, meta: nextMeta, updatedAt: now() });
      whole(card);
      if (dry) return copyOf(card);
      commit(new Map([...saved, [card.tag, card]]));
      return copyOf(card);
    },
    /**
     * Delete a card you saved, or one of yours kept as saved (`held`) — under a shipped card's tag too, where the file
     * kept one of yours; the shipped ones stay. Prunes any orchestrator references (`workers.ask`, `workers.byCard`)
     * atomically so a deleted tag cannot linger or be re-claimed silently. A read-only orchestrator's tag stays marked
     * (`holds`): the chats that ran as it only read while it is gone, until a card made again under it lifts that.
     * @param {string} tag
     * @returns {AgentCard | { tag: string, name: string, kept: true }}
     */
    remove(tag) {
      const k = String(tag ?? "");
      /** The held tags with `t` among them. @param {string} t */
      const holdsWith = (t) => new Set([...holds, t]);
      const h = kept.get(k);
      if (h) {
        // Prune dangling references to a deleted held card only when no active card (e.g. a shipped card) holds `k`.
        if (!byTag(k)) {
          const { next, nextOver } = prunedMaps(k, saved, over, now());
          commit(next, nextOver, keptBut(k), readsOnly(keptFields(h.raw)) ? holdsWith(k) : holds);
        } else {
          commit(saved, over, keptBut(k));
        }
        return { tag: k, name: h.name, kept: true };
      }
      const cur = yours(tag, "deleted");
      const { next, nextOver } = prunedMaps(cur.tag, saved, over, now());
      commit(next, nextOver, kept, readsOnly(cur) ? holdsWith(cur.tag) : holds);
      return copyOf(cur);
    },
    /**
     * Your cards the file holds that cannot be used now, each with why and its fields as an editor opens them to make it
     * again (`card`): kept until you delete one or save a card under its tag.
     */
    held: () => [...kept].map(([tag, h]) => ({ tag, name: h.name, why: h.why, card: keptFields(h.raw) })),
  };
}

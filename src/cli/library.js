// @ts-check
// `filament library agents` (x81b): Library › Agents, its worker agents and its orchestrators (the owner's of 12-06:
// Teams became orchestrators, a model of the picker's Orchestrators tab), read and changed through the routes its
// pages write with (`/agents`, `/subagents/ask`), so what the person's press weighs there is weighed here too
// (http/admin/press.js): a card that runs commands unasked, an orchestrator given more workers to ask or its workers
// that change files run side by side unasked, and one more agent your agent may use by itself are refused from a
// shell while the desktop app runs.
import { CliError, EXIT } from "./client.js";
import { askYes, readAll } from "./ask.js";
import { flagValue } from "./flows.js";
import { parallelWriters } from "../core/meta-words.js";

export const AGENTS_USAGE = "library agents [list | show <tag> | add <tag> | edit <tag> | remove <tag> | use <tag> on|off]";

/**
 * A list typed on the command line: JSON (`["npm test", "npm run lint"]`), or names with commas between them.
 * @param {string} v @returns {string[]}
 */
export const listOf = (v) => {
  const t = String(v || "").trim();
  if (t.startsWith("[")) {
    let j;
    try {
      j = JSON.parse(t);
    } catch {
      throw new CliError(`not a JSON list: ${t.slice(0, 60)}`, EXIT.usage);
    }
    if (!Array.isArray(j) || j.some((x) => typeof x !== "string")) throw new CliError("a list is strings: [\"a\", \"b\"]", EXIT.usage);
    return j.map((x) => x.trim()).filter(Boolean);
  }
  return t.split(",").map((x) => x.trim()).filter(Boolean);
};

/** On or off, typed. @param {string} v @param {string} what */
export const switchOf = (v, what) => {
  const w = String(v || "").trim().toLowerCase();
  if (["on", "yes", "true"].includes(w)) return true;
  if (["off", "no", "false"].includes(w)) return false;
  throw new CliError(`${what} takes on or off`, EXIT.usage);
};

/**
 * The fields `--json-stdin` hands in, as the route takes them, under the flags typed. @param {any} r
 * @returns {Promise<Record<string, any>>}
 */
export async function bodyIn(r) {
  if (r.flags["json-stdin"] !== true) return {};
  const text = (await readAll(r.term.input)).trim();
  let j;
  try {
    j = JSON.parse(text || "{}");
  } catch {
    throw new CliError("--json-stdin reads a JSON object from stdin: it was not JSON", EXIT.usage);
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new CliError("--json-stdin reads a JSON object from stdin", EXIT.usage);
  return j;
}

/** A removal asks first, at a terminal; elsewhere only with --yes. @param {any} r @param {string} question */
export async function sure(r, question) {
  if (r.flags.yes === true) return true;
  if (!r.term.tty) throw new CliError(`${question.replace(/\?$/, "")} asks first: add --yes`, EXIT.needsPerson);
  return askYes(r.term, question, { fallback: false });
}

/**
 * A flag that takes words, its words; "" where it is not given, and a usage error where it is given with none, as a flag
 * typed last or before another is read: saved without it, the command would say it did what it did not.
 * @param {any} r @param {string} name @param {string} takes  what it takes, as the error says it
 */
const wordsOf = (r, name, takes) => {
  if (!(name in r.flags)) return "";
  const v = flagValue(r.flags, name);
  if (!v.trim()) throw new CliError(`--${name} takes ${takes}`, EXIT.usage);
  return v;
};

/** The fields a shipped card is put back on, typed after --put-back. @param {any} r @param {readonly string[]} known */
const putBack = (r, known) => {
  const fields = listOf(wordsOf(r, "put-back", known.join(", ")));
  const bad = fields.filter((f) => !known.includes(f));
  if (bad.length) throw new CliError(`--put-back takes ${known.join(", ")}: not ${bad.join(", ")}`, EXIT.usage);
  return Object.fromEntries(fields.map((f) => [f, null]));
};

/** The first word that is no flag's, or a usage error. @param {string | undefined} w @param {string} usage */
export const need = (w, usage) => {
  if (!w) throw new CliError(`usage: filament ${usage}`, EXIT.usage);
  return w;
};

/** Rows of words in columns. @param {string[][]} rows */
export const table = (rows) => {
  const w = rows[0]?.map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? "").length))) || [];
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? String(c ?? "") : String(c ?? "").padEnd(w[i]))).join("  ").trimEnd()).join("\n");
};

/** A tag as typed: `@qa` and `qa` alike. @param {string} t */
const tagOf = (t) => String(t || "").trim().replace(/^@/, "").toLowerCase();

/** A card's models, or what it runs on with none. @param {any} c */
const modelsWords = (c) => (Array.isArray(c?.models) && c.models.length ? c.models.join(", ") : "the chat's own");
/** Whether a card is an orchestrator: picked as a chat's model, never asked as a worker. @param {any} c */
const isOrchestrator = (c) => c?.meta === true;
/** Models, each with the effort set for it. @param {readonly string[]} models @param {Record<string, string> | undefined} efforts */
const withEfforts = (models, efforts) => models.map((m) => (efforts?.[m] ? `${m} (${efforts[m]})` : m)).join(", ");
/** What an orchestrator's workers run on where neither the launch nor the chat names a model. @param {any} c */
const workersWords = (c) => (c?.workers?.models?.length ? withEfforts(c.workers.models, c.workers.efforts) : "the chat's list, else each worker's card");
/** Whose a card is. @param {any} c */
const whoseWords = (c) => (c.shipped ? "Filament" : c.plugin ? `plugin ${c.plugin}` : "yours");
/** How an orchestrator is picked, as its lines and the list say it. */
const PICK_WORDS = "pick it in the model picker's Orchestrators tab, or: filament set model.meta <tag> --chat <id>";
/** How a worker agent of yours or Filament's leads a chat as a Custom agent (the owner's of 12-11): its words lead,
 *  and the chat's mode decides what it may change. A plugin's is asked as a worker only. */
const CUSTOM_WORDS = "pick it in the model picker's Custom tab, or: filament set model.meta <tag> --chat <id>";
/**
 * A card's skills as typed after --skills: names with commas between them (or a JSON list), each loaded whole, or
 * `<name>=demand` to be loaded when the agent needs it (`=full` says whole). @param {string} v
 * @returns {{ name: string, load: string }[]}
 */
export const skillsTyped = (v) =>
  listOf(v).map((s) => {
    const at = s.lastIndexOf("=");
    const name = (at > 0 ? s.slice(0, at) : s).trim();
    const load = at > 0 ? s.slice(at + 1).trim().toLowerCase() : "full";
    if (!name || !["full", "demand"].includes(load)) throw new CliError(`--skills takes names, each loaded whole or as <name>=demand to load when needed: not ${s}`, EXIT.usage);
    return { name, load };
  });
/** A card's skills in words: each with how it loads. @param {any} c */
const skillsWords = (c) => ((c?.skills || []).length ? c.skills.map((/** @type {any} */ s) => `${s.name} (${s.load === "demand" ? "on demand" : "full"})`).join(", ") : "none");

/**
 * The card fields the flags give: --name, --good-for, --thinks, --may, --models, --sees, --may-run, --tools-off,
 * --skills (each of --models and the last three `none` for none: --models none runs it on the chat's model; --skills a,b=demand
 * as `skillsTyped` reads it); an orchestrator's --orchestrator, and its workers' --workers-models, --ask (tags,
 * `none`, or `default`: the chat's list) and --parallel on|off, over the piped body's workers.
 * `sees` keeps what the card sees of the running turn and the changes: the piped body's, else the card's.
 * @param {any} r @param {any} [card] @param {any} [piped]  what --json-stdin handed in
 */
function cardFields(r, card, piped) {
  /** @type {Record<string, any>} */
  const out = {};
  /** What each flag that takes words takes, as its usage error says it. @type {Record<string, string>} */
  const TAKES = { name: "a name", "good-for": "one line", thinks: "how it thinks", may: "read, copy or edit", models: "models, first choice first, or none", sees: "none, folded or window", "may-run": "commands, or none", "tools-off": "tool groups, or none", skills: "skills (a,b=demand), or none", "workers-models": "models, first choice first, or none", ask: "tags, none, or default", parallel: "on or off" };
  for (const [n, takes] of Object.entries(TAKES)) wordsOf(r, n, takes);
  const f = (/** @type {string} */ n) => flagValue(r.flags, n);
  if (f("name")) out.name = f("name");
  if (f("good-for")) out.goodFor = f("good-for");
  if (f("thinks")) out.thinks = f("thinks");
  if (f("may")) out.may = f("may");
  if (f("models")) out.models = f("models").trim() === "none" ? [] : listOf(f("models"));
  if (f("sees")) out.sees = { ...(card?.sees || {}), ...(piped?.sees || {}), view: f("sees") };
  if (f("may-run")) out.mayRun = f("may-run").trim() === "none" ? [] : f("may-run").trim().startsWith("[") ? listOf(f("may-run")) : [f("may-run").trim()];
  if (f("tools-off")) out.toolsOff = f("tools-off").trim() === "none" ? [] : listOf(f("tools-off"));
  if (f("skills")) out.skills = f("skills").trim() === "none" ? [] : skillsTyped(f("skills"));
  if (r.flags.orchestrator === true) out.meta = true;
  /** @type {Record<string, any>} */
  const workers = {};
  if (f("workers-models")) workers.models = f("workers-models").trim() === "none" ? [] : listOf(f("workers-models"));
  if (f("ask")) workers.ask = f("ask").trim() === "default" ? null : f("ask").trim() === "none" ? [] : listOf(f("ask")).map(tagOf);
  if (f("parallel")) workers.parallelize = switchOf(f("parallel"), "--parallel");
  if (Object.keys(workers).length) out.workers = { ...(piped?.workers || {}), ...workers };
  return out;
}

/** What a card says, line by line. @param {any} c @param {any} all  GET /agents's answer */
function cardLines(c, all) {
  const whose = c.shipped ? "ships with Filament" : c.plugin ? `from the plugin ${c.plugin}` : "yours";
  const use = (all.always || []).includes(c.tag) ? "always" : (all.ask || []).includes(c.tag) ? "yes" : "no";
  const problem = all.problems?.[c.tag];
  return [
    `@${c.tag} — ${c.name} (${whose})`,
    `  good for: ${c.goodFor || ""}`,
    `  may: ${c.may}`,
    `  models: ${modelsWords(c)}${problem ? ` — cannot run an agent now: ${problem}` : ""}`,
    `  sees: ${c.sees?.view || "none"}${c.sees?.running ? ", the turn running now" : ""}${c.sees?.changes ? `, the code changes (${c.sees.changes})` : ""}`,
    ...(c.may === "read"
      ? [(c.toolsOff || []).includes("shell") ? "  Shell is off." : "  Read-only commands include Git history and diffs. Choose copy for tests and builds."]
      : [`  runs without asking: ${(c.mayRun || []).length ? c.mayRun.join(" · ") : "nothing"}`]),
    `  goes without: ${(c.toolsOff || []).length ? c.toolsOff.join(", ") : "nothing"}`,
    `  skills: ${skillsWords(c)}`,
    `  your agent may use it: ${use}`,
    ...(c.plugin ? [] : [`  a chat runs as it (a Custom agent, in the chat's mode): ${CUSTOM_WORDS.replace("<tag>", c.tag)}`]),
    ...(c.thinks ? ["  how it thinks:", ...String(c.thinks).split("\n").map((l) => `    ${l}`)] : []),
  ];
}

/**
 * What an orchestrator says, line by line: how it is picked, what it runs on, what its workers run on and whom they
 * may be, and whether those that change files run side by side unasked.
 * @param {any} c @param {any} all  GET /agents's answer
 */
function orchestratorLines(c, all) {
  const w = c.workers || {};
  const problem = all.problems?.[c.tag];
  const workersProblem = all.workerProblems?.[c.tag]?.default;
  const byCardProblems = all.workerProblems?.[c.tag]?.byCard || {};
  const byCard = Object.entries(w.byCard || {}).map(([tag, rows]) => `@${tag} on ${/** @type {any[]} */ (rows).map((x) => (x.model || "its backing model") + (x.effort ? ` (${x.effort})` : "") + (x.codexSpeed ? ` · Codex speed ${x.codexSpeed}` : "")).join(", ")}${byCardProblems[tag] ? ` (cannot run now: ${byCardProblems[tag]})` : ""}`);
  const ask = w.ask == null ? "the chat's list" : w.ask.length ? w.ask.map((/** @type {string} */ t) => `@${t}`).join(", ") : "none";
  return [
    `@${c.tag} — ${c.name} (${c.shipped ? "ships with Filament" : c.plugin ? `from the plugin ${c.plugin}` : "yours"}), an orchestrator`,
    `  ${PICK_WORDS.replace("<tag>", c.tag)}`,
    `  good for: ${c.goodFor || ""}`,
    `  may: ${c.may}`,
    `  runs on: ${c.models?.length ? withEfforts(c.models, c.efforts) : "the chat's own model"}${problem ? ` — cannot run now: ${problem}` : ""}`,
    `  workers run on: ${workersWords(c)}${workersProblem ? ` — cannot run now: ${workersProblem}` : ""}`,
    ...(byCard.length ? [`  each worker: ${byCard.join("; ")}`] : []),
    `  workers it may ask: ${ask}`,
    `  workers that change files run side by side: ${parallelWriters(c) ? "yes, with no card to accept" : c.may === "read" ? "none: it only reads" : "each on the chat's card first"}`,
    `  goes without: ${(c.toolsOff || []).length ? c.toolsOff.join(", ") : "nothing"}`,
    `  skills: ${skillsWords(c)}`,
    ...(c.thinks ? ["  how it leads:", ...String(c.thinks).split("\n").map((l) => `    ${l}`)] : []),
  ];
}

/** The card a tag names, of every kind, or a usage error naming the list. @param {any} all @param {string} tag */
function cardIn(all, tag) {
  const c = [...(all.saved || []), ...(all.shipped || []), ...(all.plugins || [])].find((x) => String(x.tag).toLowerCase() === tag);
  if (!c) throw new CliError(`no agent @${tag}: filament library agents lists them`, EXIT.usage);
  return c;
}

/**
 * `filament library agents …`. → the lines to say, and the answer for --json.
 * @param {any} client @param {any} r  the command's run, its words after `agents`
 * @returns {Promise<{ lines: string[], json: any }>}
 */
export async function runAgents(client, r) {
  const [sub = "list", arg, ...rest] = r.words;
  /** @type {any} */
  const all = await client.get("/agents");
  if (sub === "list") {
    const every = [...(all.saved || []), ...(all.shipped || []), ...(all.plugins || [])];
    const cards = every.filter((c) => !isOrchestrator(c));
    const leads = every.filter(isOrchestrator);
    const use = (/** @type {any} */ c) => ((all.always || []).includes(c.tag) ? "always" : (all.ask || []).includes(c.tag) ? "may use" : "");
    const rows = cards.map((c) => [`@${c.tag}`, c.name, c.may, modelsWords(c), whoseWords(c), use(c)]);
    const leadRows = leads.map((c) => [`@${c.tag}`, c.name, c.may, modelsWords(c), workersWords(c), parallelWriters(c) ? "yes" : "no", whoseWords(c)]);
    const held = (all.held || []).map((/** @type {any} */ h) => `  @${h.tag}: ${h.why || "cannot be used now"}`);
    return {
      lines: [
        table([["TAG", "NAME", "MAY", "MODELS", "WHOSE", "YOUR AGENT"], ...rows]),
        ...(cards.some((c) => !c.plugin) ? [`A chat runs as one of yours or Filament's (a Custom agent, in the chat's mode): ${CUSTOM_WORDS}`] : []),
        ...(leadRows.length ? ["", `Orchestrators: ${PICK_WORDS}`, table([["TAG", "NAME", "MAY", "RUNS ON", "WORKERS RUN ON", "SIDE BY SIDE", "WHOSE"], ...leadRows])] : []),
        ...(held.length ? ["Kept but not usable now:", ...held] : []),
      ],
      json: { agents: cards, orchestrators: leads, held: all.held || [], ask: all.ask || [], always: all.always || [] },
    };
  }
  if (sub === "show") {
    const c = cardIn(all, tagOf(need(arg, "library agents show <tag>")));
    return { lines: isOrchestrator(c) ? orchestratorLines(c, all) : cardLines(c, all), json: c };
  }
  if (sub === "add") {
    const tag = tagOf(need(arg, "library agents add <tag> --name <name> --good-for <words>"));
    const from = tagOf(wordsOf(r, "from", "the tag of the agent to copy"));
    const piped = await bodyIn(r);
    const body = { ...piped, tag, ...(from ? { from } : {}), ...cardFields(r, from ? cardIn(all, from) : null, piped) };
    /** @type {any} */
    const done = await client.post("/agents", body);
    const next = isOrchestrator(done.agent) ? `An orchestrator: ${PICK_WORDS.replace("<tag>", done.agent.tag)}.` : `Your agent uses it only once you say so: filament library agents use ${done.agent.tag} on.`;
    return { lines: [`Saved @${done.agent.tag} — ${done.agent.name}${done.agent.from ? `, a copy of @${done.agent.from}` : ""}.`, ...problemLines(done, done.agent.tag), next], json: done.agent };
  }
  if (sub === "edit") {
    const tag = tagOf(need(arg, "library agents edit <tag> [--name …] [--models a,b] …"));
    const card = cardIn(all, tag);
    const piped = await bodyIn(r);
    const body = { ...piped, ...cardFields(r, card, piped), ...putBack(r, ["name", "goodFor", "thinks", "may", "models", "efforts", "sees", "mayRun", "toolsOff", "skills", "workers"]), ...(r.flags.reset === true ? { reset: true } : {}) };
    if (!Object.keys(body).length) throw new CliError("say what changes: --name, --good-for, --thinks, --may, --models, --sees, --may-run, --tools-off, --skills, an orchestrator's --workers-models, --ask or --parallel, --put-back <fields> or --reset (a shipped agent), or --json-stdin", EXIT.usage);
    /** @type {any} */
    const done = await client.put(`/agents/${encodeURIComponent(tag)}`, body);
    return { lines: [`@${done.agent.tag} changed: ${Object.keys(body).join(", ")}.`, ...problemLines(done, done.agent.tag)], json: done.agent };
  }
  if (sub === "remove") {
    const tag = tagOf(need(arg, "library agents remove <tag>"));
    const card = cardIn(all, tag);
    if (card.shipped) throw new CliError(`@${tag} ships with Filament and stays: filament library agents edit ${tag} --reset puts it back as it ships`, EXIT.usage);
    if (!(await sure(r, `Remove @${tag}?`))) return { lines: ["Nothing removed."], json: { removed: null } };
    /** @type {any} */
    const done = await client.del(`/agents/${encodeURIComponent(tag)}`);
    return { lines: [`Removed @${done.removed}.`], json: { removed: done.removed } };
  }
  if (sub === "use") {
    const tag = tagOf(need(arg, "library agents use <tag> on|off"));
    const on = switchOf(need(rest[0], "library agents use <tag> on|off"), "use");
    if (isOrchestrator(cardIn(all, tag))) throw new CliError(`@${tag} is an orchestrator: it leads a chat and is never asked as a worker. To lead one, ${PICK_WORDS.replace("<tag>", tag)}`, EXIT.usage);
    if ((all.always || []).includes(tag)) return { lines: [`Your agent can always use @${tag}.`], json: { tag, use: true } };
    // The tags whose card exists, as the page writes them: one left by an agent that is gone is no agent to name.
    const cards = new Set([...(all.saved || []), ...(all.shipped || []), ...(all.plugins || [])].map((c) => String(c.tag).toLowerCase()));
    const now = (all.ask || []).map(String).filter((/** @type {string} */ t) => cards.has(t.toLowerCase()));
    const tags = on ? [...new Set([...now, tag])] : now.filter((/** @type {string} */ t) => t !== tag);
    await client.put("/subagents/ask", { tags });
    return { lines: [on ? `Your agent may use @${tag} by itself in every chat that has not chosen its own.` : `Your agent no longer uses @${tag} by itself.`], json: { tag, use: on } };
  }
  throw new CliError(`no library agents command "${sub}" — filament help library`, EXIT.usage);
}

/** Why a card's models cannot run an agent now, where they cannot. @param {any} done @param {string} tag */
const problemLines = (done, tag) => {
  const w = done?.workerProblems?.[tag];
  return [
    ...(done?.problems?.[tag] ? [`Its models cannot run an agent now: ${done.problems[tag]}`] : []),
    ...(w?.default ? [`Its workers' models cannot run now: ${w.default}`] : []),
    ...Object.entries(w?.byCard || {}).map(([t, why]) => `What @${t} runs on under it cannot run now: ${why}`),
  ];
};

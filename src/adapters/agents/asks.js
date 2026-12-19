// @ts-check
// An agent's question in one shape (HarnessV3-ACP AC2-4). Each agent asks in its own terms: ACP's elicitation (a form,
// or a link to open), Cursor's questions and the plan it proposes, Codex's questions and its MCP servers' elicitations,
// Grok Build's questions, and the plan an agent proposes through a permission (Claude's). Each is read here into one form, which the page draws
// and an outside client's question tool carries, and the person's answer is written back in the asking agent's terms.
// In a harness session the switch answers every other permission, and one it asks about is the loop's own question
// (HarnessV3-ACP AC3-2). Pure: no I/O.
import { headChars } from "../../core/text.js";
import { parseSkillFile, unquoted } from "../../core/skill-file.js";
import { unansweredText, unansweredWhy, waitedWords } from "../../core/card-wait.js";

/**
 * @typedef {{ id: string, label: string, description: string, kind?: string, preview?: string, hears?: true }} AskChoice
 *   `kind`: a permission's choice as its agent marks it (allow_once, allow_always, reject_once, reject_always): a plan's
 *   way on that keeps it planning takes the person's words for their next message — or, where its agent reads them
 *   with it (`hears`: Grok Build 2.0's revise of the plan its CreatePlan made), in the answer itself; `preview`: what its
 *   agent shows while the choice is focused — a mockup, code or ASCII art to compare, drawn as written (`previewOf`,
 *   `previewsKept`)
 * @typedef {{
 *   id: string, header: string, prompt: string, choices: AskChoice[], several: boolean,
 *   words: "" | "text" | "number" | "integer" | "secret", wants: "string" | "number" | "integer" | "boolean" | "array",
 *   other: string | null, required: boolean, preset: string[], presetWords: string,
 * }} AskQuestion  `id`: the agent's own (a form's field, Cursor's or Codex's id); `choices` empty when it takes words
 *   only; `several`: more than one may be chosen; `words`: what the person may write instead of choosing ("" nothing);
 *   `wants`: the value the agent reads back (a form's field type); `other`: the form's field that takes the words
 *   written beside this one's choices (Claude's "Other"); `preset`/`presetWords`: the form's defaults
 * @typedef {{ tool: string, command: string, reason: string, changes: import("../../core/types.js").FileChange[],
 *   changesLeft: number, offer: { itemId: number, tool: string, shape: string } | null, review?: string,
 *   look?: import("../../core/second-look.js").LookRef | null, always?: true,
 *   keeps?: { hand: "bash" | "powershell", folder: string, commands: string[] }, hears?: true }} JudgedAsk
 *   a permission the session's switch asks about (HarnessV3-ACP AC3-2), as the loop's permission card draws it: the
 *   loop's tool the request reads as, the command whole, why it asks apart from it, each file it changes as its diff
 *   and how many more past those (AC3's drive D5), and the project's always-allow waiting for the call's shape — or,
 *   where a review rule asks (HarnessV4_Space_Plan SG-D13), the rule and its second look; `always`: the agent offers
 *   only to always allow it; `keeps`: what "Always allow in this chat" would keep of the command, where the project
 *   offers no always-allow for it (d-allow, app/agent/chat-always.js); `hears`: the agent hears the answer's words
 *   itself, as its refusal (a pre-tool hook holds the ask, k2), so nobody need tell it them after — till the hook hands
 *   the card on (`cardHandedOver`)
 * @typedef {{
 *   for: "provider" | "agent" | "app" | "command", id: string, name: string | null, label: string, host: string | null,
 *   note: string | null, replaces: boolean, why: string,
 * }} SecretAsk  a secret an agent asks the person for (app/secret-asks.js), as Filament found where it goes: a provider's
 *   key, a coding agent's sign-in key, an app's secret or a variable for commands (`id` the upstream's, the app's or the
 *   variable's, `name` the app's secret);
 *   `label` and `host` (where a provider's key is sent) in Filament's words, never the agent's; `note`: what else the
 *   person should know of the place; `replaces`: one is kept there now; `why`: the agent's own words, said as its
 * @typedef {{
 *   kind: "question" | "plan" | "link" | "permission" | "secret",
 *   from: "elicitation" | "mcp-sampling" | "cursor-question" | "cursor-plan" | "codex-question" | "grok-question" | "agent-plan" | "grok-plan" | "switch" | "filament-ask" | "filament-secret",
 *   agent: string, title: string, detail: string, call: string | null, questions: AskQuestion[],
 *   plan: { name: string, overview: string, text: string, todos: { text: string, status: string }[] } | null,
 *   link: { url: string, id: string } | null, judged: JudgedAsk | null, secret?: SecretAsk,
 * }} AskForm  `title`: the words over the questions; `detail`: more beside them — the MCP server that asks; `call`: the
 *   agent's tool call the question belongs to, where it names one; `questions`: a plan's, its agent's own ways on
 *   (`fromAgentPlan`), else none; `judged`: a permission the switch asks about, answered allow or deny (`fromJudged`);
 *   `secret`: what a secret's card asks for (`fromSecretAsk`)
 * @typedef {{ chosen: string[], words?: string }} AskReply  one question's answer: the choices' ids, the person's words
 * @typedef {{ works: boolean | null, said: string }} KeptSecret  a secret kept where it goes: whether it was seen to work
 *   there (null: nothing could try it yet), and how it went in Filament's own words, never a value nor an error's text
 * @typedef {{
 *   outcome: "answered" | "skipped" | "accepted" | "rejected" | "declined" | "cancelled" | "switched" | "kept",
 *   answers?: Record<string, AskReply>, reason?: string, told?: true, lapsed?: number, kept?: KeptSecret, nobody?: true,
 * }} AskAnswer  answered or skipped: a question; accepted or rejected (with its reason): a plan; accepted or
 *   declined: a link; answered: a permission, or a plan with its agent's own ways on, its option the one question's
 *   choice; kept (`kept`) or declined: a secret; cancelled: a stop, a hang-up, the run's end; switched: the session's
 *   switch moved while a permission it asks about waited, which is judged again (its `reason`, once the switch settles
 *   it, says how). `told`: the asker tells the agent a no's words itself, by a note into its turn (agent-worker.js
 *   `workerAsker`), so nothing else need carry them. `lapsed`: nobody answered the card in its wait, these ms, and
 *   Filament said no for the person (`lapsedAnswer`). `nobody`: nobody could be asked, the answer Filament's, its
 *   `reason` saying why (`nobodyAnswer`): never one the person's page sends
 * @typedef {import("../../core/ports.js").KeepOutcome} KeepOutcome
 * @typedef {import("../../core/ports.js").SecretKeeper} SecretKeeper
 */

/** Claude's adapter marks the field that takes the person's own words beside a question's choices with this key. */
const OTHER_KEY = "_askUserQuestionCustomAnswer";
/**
 * The end of that field's name, after its question's, as each agent names it, and where the agent says its question:
 * Claude's adapter `question_0` → `question_0_custom` (since 0.93.0 it marks the field for a JetBrains AIR client alone,
 * so a form of Filament's is read by the field's place), its field's title a header and a lone question in the form's
 * message; Antigravity `q1` → `q1_other`, unmarked, each question in its field's title and the form's message counting
 * them ("The agent has 3 questions."), so the message asks no lone question of its own (`titleAsks`).
 */
const OTHER_NAMINGS = Object.freeze([Object.freeze({ suffix: "_custom", titleAsks: false }), Object.freeze({ suffix: "_other", titleAsks: true })]);
/** Claude's adapter carries an option's preview in its enum option's `_meta` under this key (claude-agent-acp 0.93.0). */
const PREVIEW_KEY = "_claude/askUserQuestionOption";
/** The longest title, question or choice kept, in characters. */
const MAX_WORDS = 2000;
/**
 * What a form keeps of its choices' previews, in characters: each one's, and all of them together. They ride the run's
 * `ask` event, which the run log keeps whole only under 256 KB a line.
 */
const PREVIEW_KEPT = Object.freeze({ each: 10_000, all: 40_000 });
/**
 * What a proposed plan keeps: its text, its to-dos and the words of each. It rides the run's `ask` event, which the
 * run log keeps whole only under 256 KB a line.
 */
const PLAN_KEPT = Object.freeze({ text: 60_000, todos: 100, todo: 300 });
/** The words a permission's choice kind says beside its label. */
const KIND_WORDS = Object.freeze({
  allow_once: "only this time",
  allow_always: "from now on",
  reject_once: "refuse it this time",
  reject_always: "refuse it from now on",
});
/** How each kind of form may end, as the person answers it. */
const OUTCOMES = Object.freeze({
  question: ["answered", "skipped"],
  plan: ["accepted", "rejected"],
  link: ["accepted", "declined"],
  permission: ["answered"],
  // Kept only by its keeper (services/runs.js `keep`), never as an answer: what is typed on it goes nowhere else.
  secret: ["declined"],
});
/**
 * A yes to Claude's plan in a fresh context, in words: it starts over with only the plan, and how full its context is
 * now says what that saves.
 * @param {string} who @param {string} used  the percent of its context used now, as its adapter says it, or ""
 * @returns {[string, string]}
 */
const freshStart = (who, used) => ["Yes, in a fresh context", `${who} starts on it with only the plan in its context${used ? ` — ${used}% of it is used now` : ""}`];
/**
 * Claude's ways on from the plan it proposes (claude-agent-acp's `ExitPlanMode` options, HarnessV3-ACP AC3-3), by
 * option id, as the card says them and in the order it lists them. Its plain yes leaves plan mode for the mode in which
 * it asks; its yes in a fresh context starts it over with only the plan, in its own mode that decides by itself, which
 * Filament turns back to the asking one as it starts; its reject keeps it planning.
 * @type {Readonly<Record<string, { order: number, says: (who: string, used: string) => [string, string] }>>}
 */
const PLAN_WAYS = Object.freeze({
  "exit-plan-default": { order: 0, says: (who) => ["Yes, build it", `${who} leaves plan mode and starts on it`] },
  "exit-plan-clear-auto": { order: 1, says: freshStart },
  "exit-plan-clear-bypass": { order: 1, says: freshStart },
  "exit-plan-clear-accept-edits": { order: 1, says: freshStart },
  reject: { order: 3, says: (who) => ["No, keep planning", `${who} stays in plan mode: say what to change`] },
});
/**
 * Claude's yeses straight into its own modes that decide by themselves (auto, bypass permissions, accept edits): left
 * out where its plain yes is offered, as in a harness session the switch answers what it asks to do (AC3-2).
 */
const PLAN_UNASKED = Object.freeze(["exit-plan-auto", "exit-plan-bypass", "exit-plan-accept-edits"]);

/**
 * The words kept of a field: trimmed, and cut at `max` characters, never inside one.
 * @param {unknown} v @param {number} [max]
 */
const keep = (v, max = MAX_WORDS) => headChars(String(v ?? "").trim(), max);

/**
 * A choice's preview as its agent wrote it, its blank lines at the start and the spaces at its end left off — a line's
 * leading spaces are its drawing's — and none where it is no text or blank. Cut to what a form keeps by `previewsKept`.
 * @param {unknown} v @returns {{ preview?: string }}
 */
const previewOf = (v) => {
  const text = typeof v === "string" ? v.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd() : "";
  return text ? { preview: text } : {};
};

/**
 * A form's previews within what it keeps of them (`PREVIEW_KEPT`), in the order its choices are asked: one longer than
 * its own most, or than what the form has left, is cut there and says so at its end; one asked once nothing is left
 * is left out.
 * @param {AskQuestion[]} questions @returns {AskQuestion[]}
 */
function previewsKept(questions) {
  let left = PREVIEW_KEPT.all;
  for (const c of questions.flatMap((q) => q.choices)) {
    if (c.preview == null) continue;
    const most = Math.min(PREVIEW_KEPT.each, left);
    if (most <= 0) delete c.preview;
    else if (c.preview.length > most) c.preview = `${headChars(c.preview, most)}\n… (${c.preview.length.toLocaleString("en-US")} characters in all)`;
    left -= c.preview?.length ?? 0;
  }
  return questions;
}

/**
 * A question with nothing set: the readers fill what their agent gives.
 * @param {string} id @param {Partial<AskQuestion>} q @returns {AskQuestion}
 */
const question = (id, q) => {
  /** @type {AskQuestion} */
  const made = { id, header: "", prompt: "", choices: [], several: false, words: "", wants: "string", other: null, required: false, preset: [], presetWords: "", ...q };
  // A header that only says its question again is none: Antigravity titles each field with its whole question.
  return made.header === made.prompt ? { ...made, header: "" } : made;
};

/**
 * A form with nothing set but its kind and who asks.
 * @param {AskForm["kind"]} kind @param {AskForm["from"]} from @param {Partial<AskForm>} f @returns {AskForm}
 */
const form = (kind, from, f) => ({ kind, from, agent: "", title: "", detail: "", call: null, questions: [], plan: null, link: null, judged: null, ...f });

/**
 * An enum's choices: titled (`oneOf` or `anyOf`, each a `const` with its `title` and `description`, and the preview
 * Claude's adapter gives it in its `_meta`) or plain (`enum`, labelled by the older `enumNames` where it has them).
 * @param {any} f @returns {AskChoice[]}
 */
function enumChoices(f) {
  const titled = Array.isArray(f?.oneOf) ? f.oneOf : Array.isArray(f?.anyOf) ? f.anyOf : null;
  if (titled)
    return titled
      .filter((/** @type {any} */ o) => o && o.const != null)
      .map((/** @type {any} */ o) => ({ id: String(o.const), label: keep(o.title ?? o.const), description: keep(o.description), ...previewOf(o._meta?.[PREVIEW_KEY]?.preview) }));
  if (Array.isArray(f?.enum))
    return f.enum.map((/** @type {any} */ v, /** @type {number} */ i) => ({
      id: String(v),
      label: keep(Array.isArray(f.enumNames) && f.enumNames[i] != null ? f.enumNames[i] : v),
      description: "",
    }));
  return [];
}

/**
 * One field of an elicitation's form as a question, or why the card can't draw it.
 * @param {string} key @param {any} f @param {boolean} required @param {string} lone  the form's words, for its only field
 * @returns {AskQuestion | string}
 */
function fieldQuestion(key, f, required, lone) {
  const type = String(f?.type || "");
  const base = { header: keep(f?.title), prompt: keep(f?.description || lone || f?.title || key), required };
  if (type === "boolean")
    return question(key, {
      ...base,
      wants: "boolean",
      choices: [{ id: "true", label: "Yes", description: "" }, { id: "false", label: "No", description: "" }],
      preset: typeof f.default === "boolean" ? [String(f.default)] : [],
    });
  if (type === "string") {
    const choices = enumChoices(f);
    if (choices.length) return question(key, { ...base, choices, preset: choices.some((c) => c.id === f.default) ? [String(f.default)] : [] });
    return question(key, { ...base, words: "text", presetWords: typeof f.default === "string" ? f.default : "" });
  }
  if (type === "number" || type === "integer")
    return question(key, { ...base, words: type, wants: type, presetWords: Number.isFinite(f.default) ? String(f.default) : "" });
  if (type === "array") {
    const choices = enumChoices(f.items);
    if (!choices.length) return `its field “${key}” is a list with nothing to choose from`;
    const preset = Array.isArray(f.default) ? f.default.map(String).filter((/** @type {string} */ v) => choices.some((c) => c.id === v)) : [];
    return question(key, { ...base, choices, several: true, wants: "array", preset });
  }
  return `its field “${key}” is of a kind the card doesn't draw (${type || "no type"})`;
}

/**
 * An elicitation as a form: ACP's `elicitation/create`, or one Codex relays from an MCP server, which share MCP's form
 * shape. A form is its fields as questions — a field Claude's adapter marks as the words written beside another
 * field's choices, or one it names for that field unmarked, joins that question as its "Other" — and a link is its
 * address. Returns why it can't be drawn
 * instead: a field of a kind the card doesn't draw, a mode it doesn't know, an address that isn't the web's.
 * @param {any} params @param {{ agent?: string }} [o] @returns {AskForm | string}
 */
export function fromElicitation(params, { agent = "" } = {}) {
  // MCP's 2025-06-18 form names no mode, and later ones take none as a form: a schema with no mode is one.
  const mode = String(params?.mode || (params?.requestedSchema && typeof params.requestedSchema === "object" ? "form" : ""));
  const title = keep(params?.message);
  const call = params?.toolCallId ? String(params.toolCallId) : null;
  if (mode === "url") {
    const url = String(params?.url || "");
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return `its link isn't a web address (${url.slice(0, 80) || "none"})`;
    return form("link", "elicitation", { agent, title, call, link: { url, id: String(params?.elicitationId || "") } });
  }
  // Codex relays OpenAI's own form modes too; their schema is MCP's where the card can read it.
  if (mode !== "form" && mode !== "openai/form" && mode !== "openaiForm") return `it asks in a way the card doesn't draw (${mode || "no mode"})`;
  const schema = params?.requestedSchema && typeof params.requestedSchema === "object" ? params.requestedSchema : {};
  const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  /** The words-only fields, by the question whose choices they stand beside. @type {Map<string, string>} */
  const others = new Map();
  for (const [k, f] of Object.entries(props)) {
    const m = f?._meta?.[OTHER_KEY];
    if (m?.isCustomAnswer && typeof m.questionId === "string" && m.questionId !== k && props[m.questionId]) others.set(m.questionId, k);
  }
  // Unmarked (the owner's of 10-30, and of 12-07 for Antigravity's: it was a step of its own after Next): a field of
  // words alone named for a field beside it that has choices, `question_0_custom` beside `question_0`, as its agent
  // names them (`OTHER_NAMINGS`). An Other is optional: a field the form requires is a question of its own (the
  // review of 12-07: a server's required `region_other` beside `region` went unasked).
  const choosing = (/** @type {any} */ f) => enumChoices(f?.type === "array" ? f.items : f).length > 0;
  /** The questions whose field's title asks them, by their Other's naming. @type {Set<string>} */
  const titled = new Set();
  for (const [k, f] of Object.entries(props)) {
    const naming = OTHER_NAMINGS.find((n) => k.endsWith(n.suffix));
    const of = naming ? k.slice(0, -naming.suffix.length) : "";
    if (!naming || !of || required.has(k) || others.has(of) || [...others.values()].includes(k) || f?.type !== "string" || choosing(f) || !choosing(props[of])) continue;
    others.set(of, k);
    if (naming.titleAsks) titled.add(of);
  }
  const words = new Set(others.values());
  const asked = Object.keys(props).filter((k) => !words.has(k));
  /** @type {AskQuestion[]} */
  const questions = [];
  for (const k of asked) {
    // The form's words stand for its only question, unless its agent says the question in the field's own title.
    const q = fieldQuestion(k, props[k], required.has(k), asked.length === 1 && !titled.has(k) ? title : "");
    if (typeof q === "string") return q;
    const other = others.get(k);
    if (other) Object.assign(q, { other, words: q.words || "text" });
    questions.push(q);
  }
  if (!questions.length) return "its form asks nothing";
  return form("question", "elicitation", { agent, title, call, questions: previewsKept(questions) });
}

/** The id of a sampling card's one question, which its answer names. */
const SAMPLING = "sampling";

/**
 * An MCP server's request that the chat's model write for it (MCP's sampling, s6 g-sampling) as a card: what it asks
 * written — its system prompt and its messages in their words, a picture by its kind — and whether `model` may write it,
 * reading about `reads` tokens and writing at most `most`. Only the yes lets it (`sampledBy`): words alone are the
 * person's no, and the server's to read.
 * @param {{ system: string, messages: { role: string, content: { type: string, text?: string, source?: { media_type?: string } }[] }[] }} asked
 * @param {{ agent?: string, model: string, reads: number, most: number }} o @returns {AskForm}
 */
export function fromSampling(asked, { agent = "", model, reads, most }) {
  const said = [
    ...(asked.system.trim() ? [`System: ${asked.system.trim()}`] : []),
    ...asked.messages.map((m) => `${m.role === "assistant" ? "Model" : "Asked"}: ${m.content.map((c) => (c.type === "text" ? String(c.text ?? "") : `(a picture, ${c.source?.media_type || "of some kind"})`)).join(" ")}`),
  ].join("\n\n");
  const whole = said.length > MAX_WORDS ? `${headChars(said, MAX_WORDS - 40)}… (${said.length.toLocaleString("en-US")} characters in all)` : said;
  return form("question", "mcp-sampling", {
    agent,
    title: `May ${model} write what this MCP server asks?`,
    detail: "an MCP server, asking the chat's model to write for it in the middle of its tool's call",
    questions: [
      question(SAMPLING, {
        // Its answer's label on the call's card (`answerWords`): the request itself is the prompt above it.
        header: "Sampling",
        prompt: whole,
        choices: [
          {
            id: "allow",
            label: `Let ${model} write it`,
            description: `It reads about ${reads.toLocaleString("en-US")} tokens and writes at most ${most.toLocaleString("en-US")}, spent on this chat's model; what it writes goes to the server alone, not into the chat`,
          },
          { id: "deny", label: "Refuse", description: "The server is told no, in your words where you write why" },
        ],
        words: "text",
        required: true,
      }),
    ],
  });
}

/**
 * Cursor's `cursor/ask_question`: its questions, each with its choices, one or several. Cursor reads back only the
 * choices' ids, so a question takes no words of the person's, and one with nothing to choose isn't asked.
 * @param {any} params @param {{ agent?: string }} [o] @returns {AskForm | string}
 */
export function fromCursorQuestion(params, { agent = "" } = {}) {
  const questions = (Array.isArray(params?.questions) ? params.questions : [])
    .filter((/** @type {any} */ q) => q && q.id != null)
    .map((/** @type {any} */ q) =>
      question(String(q.id), {
        prompt: keep(q.prompt),
        choices: (Array.isArray(q.options) ? q.options : [])
          .filter((/** @type {any} */ o) => o && o.id != null)
          .map((/** @type {any} */ o) => ({ id: String(o.id), label: keep(o.label ?? o.id), description: "" })),
        several: q.allowMultiple === true,
      }),
    )
    .filter((/** @type {AskQuestion} */ q) => q.choices.length);
  if (!questions.length) return "it asks nothing to choose from";
  return form("question", "cursor-question", { agent, title: keep(params?.title), call: params?.toolCallId ? String(params.toolCallId) : null, questions });
}

/**
 * Cursor's `cursor/create_plan`: the plan it proposes, with its name, its overview and its to-dos (a phase's too).
 * @param {any} params @param {{ agent?: string }} [o] @returns {AskForm}
 */
export function fromCursorPlan(params, { agent = "" } = {}) {
  const phases = Array.isArray(params?.phases) ? params.phases : [];
  const todos = [...(Array.isArray(params?.todos) ? params.todos : []), ...phases.flatMap((/** @type {any} */ p) => (Array.isArray(p?.todos) ? p.todos : []))]
    .map((/** @type {any} */ t) => ({ text: keep(t?.content || t?.id, PLAN_KEPT.todo), status: String(t?.status || "pending") }))
    .filter((t) => t.text)
    .slice(0, PLAN_KEPT.todos);
  const name = keep(params?.name);
  return form("plan", "cursor-plan", {
    agent,
    title: name,
    call: params?.toolCallId ? String(params.toolCallId) : null,
    plan: { name, overview: keep(params?.overview), text: headChars(String(params?.plan ?? ""), PLAN_KEPT.text), todos },
  });
}

/**
 * Codex's `item/tool/requestUserInput`: its questions, each with its choices (Codex reads back their labels) and, where
 * it allows, the person's own words (`isOther`), masked where it asks for a secret (`isSecret`). A question with
 * nothing to choose takes words.
 * @param {any} params @param {{ agent?: string }} [o] @returns {AskForm | string}
 */
export function fromCodexQuestion(params, { agent = "" } = {}) {
  const questions = (Array.isArray(params?.questions) ? params.questions : [])
    .filter((/** @type {any} */ q) => q && q.id != null)
    .map((/** @type {any} */ q) => {
      const choices = (Array.isArray(q.options) ? q.options : [])
        .map((/** @type {any} */ o) => ({ id: String(o?.label ?? ""), label: keep(o?.label), description: keep(o?.description) }))
        .filter((/** @type {AskChoice} */ c) => c.id);
      /** @type {AskQuestion["words"]} */
      const words = q.isSecret ? "secret" : q.isOther || !choices.length ? "text" : "";
      return question(String(q.id), { header: keep(q.header), prompt: keep(q.question), choices, words });
    });
  if (!questions.length) return "it asks nothing";
  return form("question", "codex-question", { agent, call: params?.itemId ? String(params.itemId) : null, questions });
}

/**
 * Grok Build's `_x.ai/ask_user_question` (read offline on 1.0.96): its questions, each with its choices (Grok reads back
 * their labels, and a choice's `preview` is what it shows while the choice is focused), one or several (`multiSelect`),
 * and the person's own words in place of a choice, which its model is told every question takes. Grok reads its answers
 * back by each question's own words, so they are its id: a question asked twice is asked once, as is a choice listed
 * twice. A question with nothing to choose takes words alone.
 * @param {any} params @param {{ agent?: string }} [o] @returns {AskForm | string}
 */
export function fromGrokQuestion(params, { agent = "" } = {}) {
  /** @type {Set<string>} */
  const asked = new Set();
  const questions = (Array.isArray(params?.questions) ? params.questions : [])
    .filter((/** @type {any} */ q) => typeof q?.question === "string" && q.question.trim() && !asked.has(q.question) && !!asked.add(q.question))
    .map((/** @type {any} */ q) => {
      /** @type {Set<string>} */
      const listed = new Set();
      const choices = (Array.isArray(q.options) ? q.options : [])
        .map((/** @type {any} */ o) => ({ id: String(o?.label ?? ""), label: keep(o?.label), description: keep(o?.description), ...previewOf(o?.preview) }))
        .filter((/** @type {AskChoice} */ c) => c.id.trim() && !listed.has(c.id) && !!listed.add(c.id));
      return question(q.question, { prompt: keep(q.question), choices, several: q.multiSelect === true, words: "text" });
    });
  if (!questions.length) return "it asks nothing";
  return form("question", "grok-question", { agent, call: params?.toolCallId ? String(params.toolCallId) : null, questions: previewsKept(questions) });
}

/**
 * Filament's ask as its server serves it to a coding agent with none of its own (SS-08), read as the loop reads one
 * (app/agent/tools.js `askOf`): one question, its choices by their labels, and — as the loop's — the person's own words
 * instead.
 * @param {{ question: string, options: { label: string, description: string }[] }} q
 * @param {{ agent?: string, call?: string | null }} [o] @returns {AskForm}
 */
export function fromFilamentAsk(q, { agent = "", call = null } = {}) {
  const choices = q.options.map((o) => ({ id: o.label, label: keep(o.label), description: keep(o.description) }));
  return form("question", "filament-ask", { agent, call, questions: [question(FILAMENT_ASK, { prompt: keep(q.question), choices, words: "text" })] });
}
/** The id of a served ask's one question, which its answer names. */
const FILAMENT_ASK = "answer";

/**
 * What the person answered a served ask (`fromFilamentAsk`), in words the asking agent reads: the choice they picked
 * and the words they wrote, else null where they gave neither.
 * @param {AskForm} f @param {AskAnswer} a @returns {string | null}
 */
export function filamentAskSaid(f, a) {
  if (a.outcome !== "answered") return null;
  const q = f.questions[0];
  const r = a.answers?.[FILAMENT_ASK];
  const labels = (r?.chosen || []).map((id) => q?.choices.find((c) => c.id === id)?.label || id);
  const said = [...labels, ...(r?.words?.trim() ? [r.words.trim()] : [])];
  return said.length ? said.join(" — ") : null;
}

/**
 * The plan an agent proposes through a permission request — Claude's `ExitPlanMode`, which the session's switch never
 * answers (HarnessV3-ACP AC3-2) — as a plan whose answer is one of the agent's own ways on (HarnessV3-ACP AC3-3): the
 * plan whole, and one question whose choices are its options. Claude's are said in the card's words (`PLAN_WAYS`), its
 * yeses that would decide by themselves left out (`PLAN_UNASKED`); another agent's are said by their own words, else by
 * their kind's, and kept in its order, a way to keep planning last. A way whose answer carries the person's words to
 * the agent itself (`hears`) takes them on the card: its question takes words, which go with that way alone.
 * @param {{ title: string, plan: string, call?: string | null, agent?: string,
 *   options: ReadonlyArray<{ optionId: string, name?: string, kind?: string, description?: string, hears?: boolean }> }} p
 * @returns {AskForm}
 */
export function fromAgentPlan({ title, plan, call = null, options, agent = "" }) {
  const plain = options.some((o) => String(o.optionId) === "exit-plan-default");
  const who = agent || "The agent";
  const choices = options
    .filter((o) => !(plain && PLAN_UNASKED.includes(String(o.optionId))))
    .map((o) => {
      const id = String(o.optionId);
      const kind = String(o.kind || "");
      const way = PLAN_WAYS[id];
      const [label, description] = way
        ? way.says(who, /\((\d+)% used\)/.exec(String(o.name || ""))?.[1] || "")
        : [keep(o.name || id), keep(o.description) || /** @type {Record<string, string>} */ (KIND_WORDS)[kind] || ""];
      /** @type {AskChoice} */
      const choice = { id, label, description, ...(kind ? { kind } : {}), ...(o.hears ? { hears: /** @type {const} */ (true) } : {}) };
      return { choice, order: way ? way.order : /^reject/.test(kind) ? 3 : 2 };
    })
    .sort((x, y) => x.order - y.order)
    .map((x) => x.choice);
  const words = keep(title);
  return form("plan", "agent-plan", {
    agent,
    title: words,
    call,
    plan: { name: "", overview: "", text: headChars(String(plan ?? ""), PLAN_KEPT.text), todos: [] },
    questions: [question("permission", { prompt: words, choices, words: choices.some((c) => c.hears) ? "text" : "", required: true })],
  });
}

/**
 * Grok Build's calls that end its plan mode, each by the name its stream announces it under (`grokPlanExitOf`), and
 * each sending the client its plan exit (`_x.ai/exit_plan_mode`, probed offline): 1.0.96's exit_plan_mode, 2.0's
 * CreatePlan (the plan it writes) and its SwitchMode to its agent mode.
 */
export const GROK_PLAN_EXITS = Object.freeze(/** @type {const} */ (["exit_plan_mode", "CreatePlan", "SwitchMode"]));
/** @typedef {typeof GROK_PLAN_EXITS[number]} GrokPlanExit */

/**
 * Which of Grok Build's ways out of plan mode a tool call is, as its stream first announces it: by Grok's own word on
 * it (1.0.96's exit_plan_mode), else by its title — 2.0 announces its CreatePlan and SwitchMode with no word of its own,
 * titled by their names (probed offline on 2.0.15). Null for any other call.
 * @param {any} tc @returns {GrokPlanExit | null}
 */
export function grokPlanExitOf(tc) {
  const own = tc?._meta?.["x.ai/tool"]?.name;
  const named = String(own ?? tc?.title ?? "");
  return /** @type {readonly string[]} */ (GROK_PLAN_EXITS).includes(named) ? /** @type {GrokPlanExit} */ (named) : null;
}

/**
 * The to-dos of a plan file's front matter (`todos:`, a list of maps — `- id: …`, `content: …`, `status: …` —, a value
 * written as YAML's block folded into one line), each as a plan's card draws it.
 * @param {string} head  the front matter, its fences left off
 * @returns {{ text: string, status: string }[]}
 */
function planTodos(head) {
  /** @type {Record<string, string>[]} */
  const items = [];
  let listed = false;
  /** A block value being read: the to-do it is of, its key, the column its key stands at, its lines. @type {{ item: Record<string, string>, key: string, at: number, lines: string[] } | null} */
  let block = null;
  const endBlock = () => {
    if (block) block.item[block.key] = block.lines.join(" ").trim();
    block = null;
  };
  for (const line of head.split(/\r?\n/)) {
    if (block && (!line.trim() || line.length - line.trimStart().length > block.at)) {
      block.lines.push(line.trim());
      continue;
    }
    endBlock();
    if (/^\S/.test(line)) {
      listed = /^todos\s*:\s*$/.test(line);
      continue;
    }
    const m = listed ? /^(\s*)(-\s+)?([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line) : null;
    if (!m) continue;
    if (m[2]) items.push({});
    const item = items.at(-1);
    if (!item) continue;
    const value = m[4].trim();
    if (/^[>|][+-]?\d*$/.test(value)) block = { item, key: m[3], at: m[1].length + (m[2]?.length ?? 0), lines: [] };
    else item[m[3]] = unquoted(value);
  }
  endBlock();
  return items
    .map((t) => ({ text: keep(t.content || t.id, PLAN_KEPT.todo), status: String(t.status || "pending") }))
    .filter((t) => t.text)
    .slice(0, PLAN_KEPT.todos);
}

/**
 * Grok Build's plan file as its plan exit carries it (`planContent`): 2.0's CreatePlan writes its name, its overview and
 * its to-dos as the file's front matter over the plan (probed offline on 2.0.15); 1.0.96's plan.md is the plan alone, as
 * its model wrote it. All empty where it wrote none (`planContent` null).
 * @param {unknown} content
 * @returns {{ name: string, overview: string, text: string, todos: { text: string, status: string }[] }}
 */
export function grokPlanFile(content) {
  const src = typeof content === "string" ? content.replace(/^﻿/, "") : "";
  const { meta, body } = parseSkillFile(src);
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src)?.[1] ?? "";
  /** @param {unknown} v */
  const said = (v) => keep(typeof v === "string" ? v : "");
  return { name: said(meta.name), overview: said(meta.overview), text: headChars(body, PLAN_KEPT.text), todos: planTodos(head) };
}

/**
 * Grok Build's plan exit (`_x.ai/exit_plan_mode`) as a plan whose answer is one of its own ways on, as its own app offers
 * them (probed offline on 1.0.96 and 2.0.15): the plan as its file says it (`grokPlanFile`), and one question whose
 * choices are its outcomes. `approved` leaves plan mode for its agent mode, the plan's to start on; `cancelled` keeps it
 * planning, told the person wants the plan changed — with the person's words where the exit was its CreatePlan, whose
 * answer carries them (`feedback`); at any other exit nothing carries them, so they go as the person's next message;
 * `abandoned` drops the plan and leaves plan mode, offered where Grok says so to its model — not at 2.0's SwitchMode,
 * whose model is then told its switch was refused as it leaves plan mode. `exit`: the call that sent it
 * (`grokPlanExitOf`), null where none was announced: its way to approve and its way to keep planning alone.
 * @param {any} params @param {{ agent?: string, exit?: GrokPlanExit | null }} [o]
 * @returns {AskForm}
 */
export function fromGrokPlan(params, { agent = "", exit = null } = {}) {
  const who = agent || "The agent";
  const file = grokPlanFile(params?.planContent);
  const options = [
    { optionId: "approved", kind: "allow_once", name: "Yes, build it", description: `${who} leaves plan mode and starts on it` },
    { optionId: "cancelled", kind: "reject_once", name: "No, keep planning", description: `${who} stays in plan mode: say what to change`, hears: exit === "CreatePlan" },
    ...(exit === "CreatePlan" || exit === "exit_plan_mode"
      ? [{ optionId: "abandoned", kind: "reject_once", name: "No, drop the plan", description: `${who} leaves plan mode without it: say what to do instead` }]
      : []),
  ];
  const title = file.text || file.name ? `${who} proposes this plan` : `${who} asks to leave plan mode`;
  const f = fromAgentPlan({ title, plan: file.text, call: params?.toolCallId ? String(params.toolCallId) : null, options, agent });
  return { ...f, from: "grok-plan", plan: { ...(f.plan || { text: "" }), name: file.name, overview: file.overview, todos: file.todos } };
}

/**
 * The answer to Grok Build's plan exit (`fromGrokPlan`): the outcome of the way the person chose, with their words as its
 * `feedback` where that way's answer carries them (`hears`). Anything else — a stop, nobody to ask — keeps it planning,
 * none of its plan approved.
 * @param {AskForm} f @param {AskAnswer} a
 * @returns {{ outcome: "approved" | "cancelled" | "abandoned", feedback?: string }}
 */
export function toGrokPlan(f, a) {
  const r = a.outcome === "answered" ? a.answers?.permission : null;
  const way = f.questions[0]?.choices.find((c) => c.id === r?.chosen?.[0]);
  if (!way || !["approved", "cancelled", "abandoned"].includes(way.id)) return { outcome: "cancelled" };
  const words = way.hears ? String(r?.words ?? "").trim() : "";
  return { outcome: /** @type {"approved" | "cancelled" | "abandoned"} */ (way.id), ...(words ? { feedback: words } : {}) };
}

/** How much of a command a judged permission's card shows: a command on another machine longer than this is refused. */
export const JUDGED_COMMAND_CHARS = 20_000;

/** The two answers to a permission the session's switch asks about: the loop card's Allow and Deny. */
const JUDGED_CHOICES = Object.freeze([
  { id: "allow", label: "Allow", description: "only this time" },
  { id: "deny", label: "Deny", description: "reject it for now" },
]);

/** What Allow grants where the agent offers only to always allow it: calls like it unasked, for its session. */
export const ALWAYS_ALLOW_WORDS = "always: the agent runs calls like it without asking again this session";
/** Why a sub-agent's call asks where its agent offers only to always allow it, said where its ask is drawn (the Team card). */
export const ALWAYS_REASON = "its agent offers only to always allow it: once allowed, it runs calls like it without asking again for the rest of its session";

/**
 * The cards a pre-tool hook handed to the agent's own ask (k2: acp/bridge.js `#preToolAnswer`), whose answer carries no
 * words: the asker that answers tells them (`cardHandedOver`). Kept here alone, never on the card: the card as it went out
 * still says the agent hears them, so no page — the one that held it, one opened since, another device — sends them
 * too, and they go once.
 * @type {WeakSet<AskForm>}
 */
const HANDED = new WeakSet();
/** The hook handed this card on. @param {AskForm} form */
export const handOverCard = (form) => void HANDED.add(form);
/** Whether the hook handed this card on: its answer's words are the asker's to tell. @param {AskForm} form */
export const cardHandedOver = (form) => HANDED.has(form);

/**
 * A permission the session's switch asks the person about (HarnessV3-ACP AC3-2), in the loop's words: its question
 * (the gate's, or a rule's), the command whole and why it asks, the files it changes as their diffs, and the
 * always-allow waiting for the call's shape — or, where a review rule asks (HarnessV4_Space_Plan SG-D13), the rule and
 * its second look, with no always-allow. It is answered Allow or Deny — Deny with the person's words, which go to
 * the agent as their message — or judged again when the switch moves (`switched`). `always`: the agent offers only to
 * always allow it, so Allow grants that, as its card says. `keeps`: what "Always allow in this chat" would keep
 * (d-allow) — the page presses that first, on the session's route, and then answers Allow.
 * @param {{ agent: string, call?: string | null, tool: string, words: string, command?: string, reason?: string,
 *   changes?: import("../../core/types.js").FileChange[], changesLeft?: number,
 *   offer?: { itemId: number, tool: string, shape: string } | null, review?: string | null,
 *   look?: import("../../core/second-look.js").LookRef | null, always?: boolean,
 *   keeps?: { hand: "bash" | "powershell", folder: string, commands: string[] } | null, hears?: boolean }} o
 * @returns {AskForm}
 */
export function fromJudged({ agent, call = null, tool, words, command = "", reason = "", changes = [], changesLeft = 0, offer = null, review = null, look = null, always = false, keeps = null, hears = false }) {
  const choices = JUDGED_CHOICES.map((c) => (always && c.id === "allow" ? { ...c, description: ALWAYS_ALLOW_WORDS } : { ...c }));
  return form("permission", "switch", {
    agent,
    title: keep(words),
    call,
    questions: [question("permission", { prompt: keep(words), choices, words: "text", required: true })],
    judged: { tool, command: keep(command, JUDGED_COMMAND_CHARS), reason: keep(reason), changes, changesLeft, offer, ...(review ? { review, look } : {}), ...(always ? { always: true } : {}), ...(keeps ? { keeps } : {}), ...(hears ? { hears: true } : {}) },
  });
}

/** How much of the agent's words on why it asks for a secret its card shows. */
const SECRET_WHY_CHARS = 500;

/**
 * A secret an agent asks the person for (app/secret-asks.js), as its card draws it: where it goes, in Filament's words
 * (`secret.label`, `host`, `note`), and why the agent asks, in its own. It has no question: what the person types goes
 * to its keeper alone (`keepOn`), and the card is answered Not now (`declined`) or settled as kept.
 * @param {{ agent?: string, call?: string | null, secret: SecretAsk }} o @returns {AskForm}
 */
export function fromSecretAsk({ agent = "", call = null, secret }) {
  const s = { ...secret, why: keep(secret.why, SECRET_WHY_CHARS) };
  return form("secret", "filament-secret", { agent, call, title: keep(`${agent || "The agent"} asks for ${s.label}`), detail: s.why, secret: s });
}

/**
 * Each secret card's keeper, kept beside the card and never on it (`keepOn`): the card goes out on the run's events and
 * into the record, which a keeper has no place in.
 * @type {WeakMap<AskForm, SecretKeeper>}
 */
const KEEPERS = new WeakMap();
/** The keeper of a secret's card, as the card goes out. @param {AskForm} form @param {SecretKeeper} keeper */
export const keepOn = (form, keeper) => void KEEPERS.set(form, keeper);
/** A card's keeper, or null for every card but a secret's. @param {AskForm} form @returns {SecretKeeper | null} */
export const keeperOf = (form) => KEEPERS.get(form) ?? null;

/**
 * What a form asks, in a few words: its title, else its first question, its plan's name or its link.
 * @param {AskForm} f
 */
export const askedOf = (f) => f.title || f.questions[0]?.prompt || f.plan?.name || f.link?.url || "a question";

/**
 * How a question ended that nobody answered: with the answer its signal was aborted with — the agent settled it itself,
 * as a link it saw completed — else cancelled.
 * @param {AbortSignal | null | undefined} signal @returns {AskAnswer}
 */
export const endedBy = (signal) => (signal?.aborted && typeof signal.reason?.outcome === "string" ? signal.reason : { outcome: "cancelled" });

/**
 * Whether an answer fits its form: what the page sends is checked before it reaches the agent. Returns why not, or "".
 * @param {AskForm} f @param {any} a @returns {string}
 */
export function checkAnswer(f, a) {
  const outcome = String(a?.outcome || "");
  // A permission the switch asks about is judged again when the switch moves (AC3-2); a plan with its agent's own ways
  // on is answered with one of them, as a permission is (AC3-3).
  const allowed = f.judged ? [...OUTCOMES.permission, "switched"] : f.kind === "plan" && f.questions.length ? OUTCOMES.permission : OUTCOMES[f.kind];
  // A secret's Not now carries no words: a reason on one is Filament's, where nobody could be asked (`nobodyAnswer`).
  if (f.kind === "secret") return outcome === "declined" && a.reason == null ? "" : "a secret's card is answered Not now (declined, with no words) here; what is typed on it goes to its own route, which keeps it where it belongs";
  if (!allowed.includes(outcome)) return `the answer to ${f.kind === "plan" ? "a plan" : f.kind === "link" ? "a link" : `a ${f.kind}`} is ${allowed.join(" or ")}; this was ${outcome || "none"}`;
  if (outcome === "switched") return "";
  if (outcome !== "answered") return a.reason != null && typeof a.reason !== "string" ? "a reason is words" : "";
  const answers = a.answers && typeof a.answers === "object" ? a.answers : {};
  for (const id of Object.keys(answers)) if (!f.questions.some((q) => q.id === id)) return `the form asks no question “${id}”`;
  for (const q of f.questions) {
    const r = answers[q.id];
    const chosen = Array.isArray(r?.chosen) ? r.chosen.map(String) : [];
    const words = typeof r?.words === "string" ? r.words.trim() : "";
    const unknown = chosen.find((id) => !q.choices.some((c) => c.id === id));
    if (unknown != null) return `“${unknown}” isn't one of the choices for “${q.prompt || q.id}”`;
    if (chosen.length > 1 && !q.several) return `“${q.prompt || q.id}” takes one choice`;
    if (words && !q.words) return `“${q.prompt || q.id}” takes no words, only its choices`;
    // A plan's ways take the person's words only with one whose answer carries them to its agent (`hears`): with any
    // other they go as the person's next message, never in the answer.
    if (words && f.kind === "plan" && !chosen.some((id) => q.choices.find((c) => c.id === id)?.hears))
      return `the way chosen for “${q.prompt || q.id}” carries no words: they go as your next message`;
    if (words && (q.words === "number" || q.words === "integer") && !(q.words === "integer" ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/).test(words))
      return `“${q.prompt || q.id}” takes ${q.words === "integer" ? "a whole number" : "a number"}`;
    if (q.required && !chosen.length && !words) return `“${q.prompt || q.id}” needs an answer`;
  }
  return "";
}

/**
 * The answer when nobody can be asked (no page, no question tool): a question is skipped, a link declined, a plan
 * accepted, as Cursor accepts its own when its client can't ask. A permission has none: its policy decides. Nor has a
 * plan with its agent's own ways on: its agent hears it cancelled.
 * @param {AskForm} f @returns {AskAnswer | null}
 */
export function nobodyAnswer(f) {
  if (f.kind === "question") return { outcome: "skipped", reason: "nobody could be asked here", nobody: true };
  if (f.kind === "link") return { outcome: "declined" };
  if (f.kind === "secret") return { outcome: "declined", reason: "nobody could be asked here", nobody: true };
  if (f.kind === "plan" && !f.questions.length) return { outcome: "accepted" };
  return null;
}

/**
 * What Filament answers for the person on a permission card nobody answered in its wait (core/card-wait.js, the owner's
 * of 11-30): a no that is nobody's — its `reason` says why, and its words are what the agent's model reads —, with how
 * long it waited (`lapsed`). Null for any other form: a question waits until the person answers it.
 * @param {AskForm} f @param {number} ms @returns {AskAnswer | null}
 */
export const lapsedAnswer = (f, ms) =>
  f.judged ? { outcome: "answered", answers: { permission: { chosen: ["deny"], words: unansweredText(ms) } }, reason: unansweredWhy(ms), lapsed: ms } : null;

/**
 * Whether an answer is the person's own word to the agent, as the loop takes one (core/quiet.js: it begins a new stretch
 * of steps with no words to them): a question answered or skipped, a plan's yes or no, a link opened or declined, a
 * permission refused or answered in words of their own — never an Allow alone, a cancel, the switch settling it, or
 * Filament's no to a card nobody answered.
 * @param {AskForm} f @param {AskAnswer | null | undefined} a
 */
export function answeredByPerson(f, a) {
  if (!a || a.outcome === "cancelled" || a.outcome === "switched" || a.lapsed) return false;
  if (f.kind !== "permission") return true;
  const refuses = (/** @type {string} */ id) => id === "deny" || /^reject/.test(String(f.questions.flatMap((q) => q.choices).find((c) => c.id === id)?.kind || ""));
  return Object.values(a.answers || {}).some((r) => !!r?.words?.trim() || (r?.chosen || []).some(refuses));
}

/**
 * What the person answered, in words, a line a question — for the transcript's card, the record and a later reload. A
 * secret is never said.
 * @param {AskForm} f @param {AskAnswer | null} a @returns {string[]}
 */
export function answerWords(f, a) {
  if (!a || a.outcome === "cancelled") return ["Cancelled"];
  if (a.lapsed) return [`Not answered in ${waitedWords(a.lapsed)}: Filament said no for you, and the agent went on without it`];
  if (f.kind === "plan" && !f.questions.length) return [a.outcome === "accepted" ? "Accepted" : `Rejected${a.reason ? `: ${keep(a.reason, 400)}` : ""}`];
  if (f.kind === "link") return [a.outcome === "accepted" ? "Opened" : "Declined"];
  if (f.kind === "secret") return [a.outcome === "kept" ? `Kept${a.kept?.said ? ` — ${a.kept.said}` : ""}` : a.reason ? `Not kept: ${keep(a.reason, 400)}` : "Not now"];
  if (a.outcome === "skipped") return ["Skipped"];
  return f.questions.map((q) => {
    const r = a.answers?.[q.id];
    const labels = (r?.chosen || []).map((id) => q.choices.find((c) => c.id === id)?.label || id);
    const words = r?.words?.trim() ? (q.words === "secret" ? "(hidden)" : r.words.trim()) : "";
    const said = [...labels, ...(words ? [words] : [])].join(", ") || "skipped";
    if (f.kind === "plan") return said;
    if (f.kind === "permission") return a.reason ? `${said} — ${keep(a.reason, 400)}` : said;
    // A question that ends in its own mark takes its answer after a space: "Which database? Postgres".
    const asked = q.header || q.prompt || q.id;
    return /[?:？：]$/.test(asked) ? `${asked} ${said}` : `${asked}: ${said}`;
  });
}

/**
 * What the asking agent hears of an answer, in the card's words (`answerWords`): Grok Build's question nobody could be
 * asked fails in Filament's reason (`toGrokQuestion`), which it hears so, never as a skip.
 * @param {AskForm} f @param {AskAnswer} a @returns {string[]}
 */
export const heardOf = (f, a) => (f.from === "grok-question" && a.nobody ? [`Failed: ${a.reason || "nobody could be asked here"}`] : answerWords(f, a));

/**
 * A number the person wrote, as the form's field wants it.
 * @param {string} words @param {AskQuestion["wants"]} wants
 */
const asValue = (words, wants) => (wants === "number" || wants === "integer" ? Number(words) : words);

/**
 * The answer to an elicitation (ACP's, or one Codex relays): accepted with the form's content, each field as its type
 * wants it — the words written beside a question's choices in the field that takes them — declined, or cancelled.
 * @param {AskForm} f @param {AskAnswer} a @returns {{ action: "accept" | "decline" | "cancel", content?: Record<string, unknown> }}
 */
export function toElicitation(f, a) {
  if (a.outcome === "cancelled") return { action: "cancel" };
  if (f.kind === "link") return a.outcome === "accepted" ? { action: "accept" } : { action: "decline" };
  if (a.outcome !== "answered") return { action: "decline" };
  /** @type {Record<string, unknown>} */
  const content = {};
  for (const q of f.questions) {
    const r = a.answers?.[q.id];
    const words = r?.words?.trim() || "";
    const chosen = r?.chosen || [];
    if (words && q.other) content[q.other] = words;
    else if (words) content[q.id] = asValue(words, q.wants);
    if (!chosen.length || (words && !q.other)) continue;
    content[q.id] = q.wants === "array" ? chosen : q.wants === "boolean" ? chosen[0] === "true" : chosen[0];
  }
  return { action: "accept", content };
}

/**
 * The person's word on a sampling card (`fromSampling`): yes only where they chose to let the model write it; else no,
 * in the words the server is told — theirs where they wrote some, else how it ended unanswered.
 * @param {AskAnswer | null} a @returns {{ yes: true } | { yes: false, words: string }}
 */
export function sampledBy(a) {
  const r = a?.outcome === "answered" ? a.answers?.[SAMPLING] : null;
  if (r?.chosen?.includes("allow")) return { yes: true };
  const theirs = r?.words?.trim() || "";
  if (r) return { yes: false, words: `The person refused this sampling request${theirs ? `: ${theirs}` : "."}` };
  if (a?.outcome === "skipped") return { yes: false, words: "The person skipped this sampling request." };
  return { yes: false, words: "Nobody said yes to this sampling request: nobody could be asked, or the call it belongs to ended first." };
}

/**
 * The answer to Cursor's `cursor/ask_question`: the questions answered with their choices' ids, skipped with why, or
 * cancelled. An answer that chose nothing is a skip.
 * @param {AskForm} f @param {AskAnswer} a
 */
export function toCursorQuestion(f, a) {
  if (a.outcome === "cancelled") return { outcome: { outcome: "cancelled" } };
  const answers = a.outcome === "answered"
    ? f.questions.map((q) => ({ questionId: q.id, selectedOptionIds: a.answers?.[q.id]?.chosen || [] })).filter((x) => x.selectedOptionIds.length)
    : [];
  if (answers.length) return { outcome: { outcome: "answered", answers } };
  return { outcome: { outcome: "skipped", reason: a.reason || "The person skipped the questions" } };
}

/**
 * The answer to Cursor's `cursor/create_plan`: accepted (Cursor then saves the plan itself), rejected with the person's
 * words, or cancelled.
 * @param {AskAnswer} a
 */
export function toCursorPlan(a) {
  if (a.outcome === "accepted") return { outcome: { outcome: "accepted" } };
  if (a.outcome === "rejected") return { outcome: { outcome: "rejected", ...(a.reason?.trim() ? { reason: a.reason.trim() } : {}) } };
  return { outcome: { outcome: "cancelled" } };
}

/**
 * The answer to Codex's `requestUserInput`: each answered question's chosen labels and the person's words, by its id.
 * A skip, or a stop, answers none.
 * @param {AskForm} f @param {AskAnswer} a
 * @returns {{ answers: Record<string, { answers: string[] }> }}
 */
export function toCodexQuestion(f, a) {
  /** @type {Record<string, { answers: string[] }>} */
  const answers = {};
  if (a.outcome === "answered")
    for (const q of f.questions) {
      const r = a.answers?.[q.id];
      const said = [...(r?.chosen || []), ...(r?.words?.trim() ? [r.words.trim()] : [])];
      if (said.length) answers[q.id] = { answers: said };
    }
  return { answers };
}

/**
 * The answer to Grok Build's `_x.ai/ask_user_question` (read offline on 1.0.96), its outcome named by `outcome`:
 * accepted, with each answered question's answer by its words — the chosen labels, a list where it takes several, else
 * the person's words in place of a choice — and beside a pick the question's annotation: the words written beside it as
 * its notes, which Grok tells its model as the user's notes, and the preview of the one choice picked where the question
 * takes one, which Grok tells its model as the selected preview; cancelled where none was answered (the person's skip, a
 * stop), which Grok tells its model as the user declining to answer. One nobody could be asked (`nobody`) fails in
 * Filament's reason (`fails`), which Grok tells its model as the client's words: never as the user's no.
 * @param {AskForm} f @param {AskAnswer} a
 * @returns {{ outcome: "accepted", answers: Record<string, string | string[]>, annotations?: Record<string, { preview?: string, notes?: string }> } | { outcome: "cancelled" } | { fails: string }}
 */
export function toGrokQuestion(f, a) {
  /** @type {Record<string, string | string[]>} */
  const answers = {};
  /** @type {Record<string, { preview?: string, notes?: string }>} */
  const annotations = {};
  if (a.outcome === "answered")
    for (const q of f.questions) {
      const r = a.answers?.[q.id];
      const chosen = r?.chosen || [];
      const words = r?.words?.trim() || "";
      if (!chosen.length && !words) continue;
      answers[q.id] = !chosen.length ? words : q.several ? chosen : chosen[0];
      const preview = !q.several && chosen.length ? q.choices.find((c) => c.id === chosen[0])?.preview : undefined;
      const notes = chosen.length ? words : "";
      if (preview || notes) annotations[q.id] = { ...(preview ? { preview } : {}), ...(notes ? { notes } : {}) };
    }
  if (Object.keys(answers).length) return { outcome: "accepted", answers, ...(Object.keys(annotations).length ? { annotations } : {}) };
  if (a.nobody) return { fails: a.reason || "nobody could be asked here" };
  return { outcome: "cancelled" };
}

/**
 * The answer to an ACP permission request: the option the person chose, or cancelled.
 * @param {AskAnswer | null} a
 * @returns {{ outcome: { outcome: "selected", optionId: string } | { outcome: "cancelled" } }}
 */
export function toPermission(a) {
  const id = a?.outcome === "answered" ? a.answers?.permission?.chosen?.[0] : null;
  return id ? { outcome: { outcome: "selected", optionId: String(id) } } : { outcome: { outcome: "cancelled" } };
}

/**
 * The questions an outside client's question tool is asked: a form's own (a plan's ways on, where its agent offers
 * them), and a plan or a link as one question with its two answers (and the person's words, a plan's reason to reject
 * it).
 * @param {AskForm} f @returns {AskQuestion[]}
 */
export function clientQuestions(f) {
  if (f.kind === "plan" && !f.questions.length)
    return [
      question("plan", {
        header: "Plan",
        prompt: `Accept the plan “${f.plan?.name || f.agent || "proposed"}”?${f.plan?.overview ? ` ${f.plan.overview}` : ""}`,
        choices: [
          { id: "accepted", label: "Accept", description: "the agent goes on with this plan" },
          { id: "rejected", label: "Reject", description: "the agent plans again" },
        ],
        words: "text",
      }),
    ];
  if (f.kind === "link")
    return [
      question("link", {
        header: "Link",
        prompt: `${f.title ? `${f.title} ` : ""}Open ${f.link?.url || "the link"}?`,
        choices: [
          { id: "accepted", label: "Open it", description: "you open the link yourself" },
          { id: "declined", label: "Decline", description: "the agent goes on without it" },
        ],
      }),
    ];
  return f.questions;
}

/**
 * What an outside client's question tool says each question was answered, in its machine format, as it was written:
 * a JSON object of question to answer (beside the tool's input, under `answers`, or not), the answer a string or a list
 * of them; else Claude Code's `"<question>"="<answer>"` pairs (`User has answered your questions: "Q1"="A1", "Q2"="A2".
 * You can now continue…`), each answer running to the last quote before the next pair, or before the end. Where the
 * tool asked one question, its one answer or one pair is that question's though its words aren't echoed, and else the
 * result whole is (a client that returns what was chosen). Null for a question it says nothing of. Only these say
 * what was chosen: words are never searched for a choice's name.
 * @param {string} text @param {string[]} asked  the questions' words, as the tool was given them
 * @returns {(string | string[] | null)[]}
 */
export function clientSaid(text, asked) {
  const t = String(text || "");
  /** @type {any} */
  let j = null;
  try {
    j = JSON.parse(t);
  } catch {}
  if (j && typeof j === "object" && !Array.isArray(j)) {
    const said = j.answers && typeof j.answers === "object" && !Array.isArray(j.answers) ? j.answers : j;
    const keys = Object.keys(said);
    return asked.map((w) => {
      const v = Object.hasOwn(said, w) ? said[w] : asked.length === 1 && keys.length === 1 ? said[keys[0]] : null;
      return typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
    });
  }
  const at = asked.map((w) => (w ? t.indexOf(`"${w}"="`) : -1));
  return asked.map((w, i) => {
    let from = at[i] < 0 ? -1 : at[i] + w.length + 4;
    if (from < 0 && asked.length === 1) {
      const pair = t.indexOf('"="');
      if (pair < 0) return t.trim() || null;
      from = pair + 3;
    }
    if (from < 0) return null;
    const next = at.filter((x) => x >= from).sort((x, y) => x - y)[0];
    const part = t.slice(from, next ?? t.length);
    const end = part.lastIndexOf('"');
    return end < 0 ? null : part.slice(0, end);
  });
}

/**
 * One question's answer, from what the client said of it (`clientSaid`): a choice's label exactly as it was shown, or
 * — where several may be chosen — each of the labels joined by commas (or listed) as Claude Code joins them; what names
 * no choice is the person's own words, where the question takes them.
 * @param {AskQuestion} q @param {string | string[] | null} said @returns {AskReply | null}
 */
function replyIn(q, said) {
  if (said == null) return null;
  /** @param {string} w */
  const label = (w) => q.choices.find((c) => c.label === w.trim())?.id;
  const pieces = Array.isArray(said) ? said : label(said) != null || !q.several ? [said] : said.split(", ");
  const chosen = pieces.map(label).filter((id) => id != null).map(String);
  const words = pieces.filter((p) => label(p) == null).join(", ").trim();
  if (!chosen.length && !(q.words && words)) return null;
  return { chosen: q.several ? chosen : chosen.slice(0, 1), ...(q.words && words ? { words: words.slice(0, MAX_WORDS) } : {}) };
}

/**
 * The answer an outside client's question tool gave (to `clientQuestions`), read back per question from its machine
 * format (`clientSaid`), a choice by its exact label alone. A result that is an error, or that answers nothing, is a
 * skip; a plan's is a rejection, with the person's words as its reason.
 * @param {AskForm} f @param {string} text @param {boolean} [isError] @returns {AskAnswer}
 */
export function answerFromText(f, text, isError = false) {
  const qs = clientQuestions(f);
  // As `buildQuestions` asks them.
  const said = clientSaid(isError ? "" : text, qs.map((q) => q.prompt || f.title));
  /** @type {Record<string, AskReply>} */
  const answers = {};
  qs.forEach((q, i) => {
    const r = replyIn(q, said[i]);
    if (r) answers[q.id] = r;
  });
  if (f.kind === "plan" && !f.questions.length) {
    const r = answers.plan;
    return r?.chosen[0] === "accepted" ? { outcome: "accepted" } : { outcome: "rejected", ...(r?.words ? { reason: r.words } : {}) };
  }
  if (f.kind === "link") return { outcome: answers.link?.chosen[0] === "accepted" ? "accepted" : "declined" };
  return Object.keys(answers).length ? { outcome: "answered", answers } : { outcome: "skipped" };
}

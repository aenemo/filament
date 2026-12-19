// @ts-check
// The interaction blocks: the permission block, the input-required block, the error banner, and the limit card that
// takes the banner's place where a coding agent's plan stopped its turn (HarnessV3-ACP AC3-6). A permission to change
// a file shows the change: its file, and its diff (AC3's drive D5).
// They sit above the composer. Allow says the person's press (`allow`), never a word read for a yes; Deny says no, with the feedback text when the developer
// wrote one; Always allow appears where the ask carries the always-allow for its call's shape (`paused.offer`,
// HarnessV3-Views V3) — from the first ask of a shape (HarnessV4_Tasks E3) — and makes that rule; where the project
// offers none for a command, Always allow in this chat appears with what it keeps (`paused.keeps`, d-allow): exactly
// that command, in this chat. One always-row a card. A review rule's ask
// (HarnessV4_Space_Plan SG-D13) names the rule and has the Reviewer's second look on top, and never Always allow. A
// question with choices (HarnessV3-Tools TL-D11) sends the chosen label, or the developer's own words under Other….
import { h } from "../../lib/dom.js";
import { fmt } from "../../lib/format.js";
import { ICONS } from "../lib/icons.js";
import { failureCard, failureWords } from "../lib/failure.js";
import { keepsWords, offerWords } from "../lib/labels.js";
import { inlineMarks, spanWords, tok } from "../widgets/kit.js";
import { diffView, menu } from "../lib/ui.js";
import { copyText } from "../lib/clipboard.js";
import { richDiff } from "../lib/diff-render.js";
import { alternativesOf, limitWords, summaryWords, whenWords } from "../../lib/accounts.js";
import { CARRY_WORDS } from "../../lib/context-words.js";
import { askPick, carryPick, switchPick, transferFits, transferTokens } from "../../lib/card-picks.js";
import { LEVELS, prettyModel, codexSpeedName } from "../lib/families.js";
import { carryStep } from "../widgets/carry.js";
import { compactingRow } from "./compacting.js";
import { secondLookView } from "./second-look.js";
import { unsent } from "./history.js";

/** Why a request whose agent offers only to always allow it asks, under its command or its changes. */
export const ALWAYS_ONLY = "The agent offers only to always allow this: once allowed, it runs calls like it without asking again for the rest of its session, whatever the switch says then.";

/**
 * The rows a block offers to choose from — the permission block's and a question's: a click chooses a row, a
 * double-click sends it; the confirm button is named for the chosen row; ↑/↓ move the choice and Enter sends it —
 * Ctrl+Enter from inside the block's text box, where Enter is a new line. The text box shows while a row that takes
 * words is chosen. `arm` wires the block's keys and chooses the first row.
 * @param {typeof h} mk @param {HTMLElement} text  the block's text box
 */
function choiceList(mk, text) {
  const confirm = mk("button", { class: "primary sm", type: "button" });
  /** @type {{ row: HTMLElement, button: string, words: boolean, go: () => void }[]} */
  const choices = [];
  let at = 0;
  /** @param {number} i */
  const choose = (i) => {
    at = i;
    choices.forEach((c, j) => {
      c.row.classList.toggle("on", j === i);
      c.row.setAttribute("aria-selected", j === i ? "true" : "false");
    });
    confirm.textContent = choices[i].button;
    text.classList.toggle("hidden", !choices[i].words);
  };
  /**
   * A row: its label, what it means, what sending it does. `words`: it sends the text box's words; `button`: what
   * the confirm button says while it is chosen (its label by default); `title`: what a resting pointer reads on it.
   * @param {string} label @param {string | any[]} desc  its words, or their nodes @param {() => void} go
   * @param {{ words?: boolean, button?: string, title?: string }} [o]
   */
  const option = (label, desc, go, { words = false, button = label, title = "" } = {}) => {
    const i = choices.length;
    const row = mk("button", { class: "ix-option", type: "button", role: "option", ...(title ? { title } : {}) },
      mk("span", { class: "ix-option-mark", html: ICONS.check }),
      mk("span", { class: "ix-option-label" }, label),
      desc.length ? mk("span", { class: "ix-option-desc" }, ...(Array.isArray(desc) ? desc : [desc])) : null);
    row.addEventListener("click", () => choose(i));
    row.addEventListener("dblclick", go);
    choices.push({ row, button, words, go });
    return row;
  };
  confirm.addEventListener("click", () => choices[at].go());
  /** @param {HTMLElement} block */
  const arm = (block) => {
    block.addEventListener("keydown", (e) => {
      const inText = e.target === text;
      if (e.key === "ArrowDown" && !inText) { e.preventDefault(); choose((at + 1) % choices.length); }
      else if (e.key === "ArrowUp" && !inText) { e.preventDefault(); choose((at - 1 + choices.length) % choices.length); }
      else if (e.key === "Enter" && (!inText || e.ctrlKey || e.metaKey)) { e.preventDefault(); choices[at].go(); }
    });
    choose(0);
    return block;
  };
  return { option, confirm, arm };
}

/** The choice a card's radio takes (`drawChoices`). @param {Element} r */
const choiceOf = (r) => String(r.getAttribute("data-choice") ?? "");
/** Whether a card's radio can be taken now. @param {Element} r */
const choosable = (r) => r.getAttribute("aria-disabled") !== "true" && !(/** @type {HTMLButtonElement} */ (r).disabled);
/** A group's radios, in their order. @param {Element} group @returns {HTMLElement[]} */
const radiosOf = (group) => /** @type {HTMLElement[]} */ (Array.from(group.children).filter((r) => r.getAttribute("role") === "radio"));

/**
 * A group of a card's choices, drawn again as the card is (`drawChoices`), that keeps the keyboard's place (the review of
 * 12-06: the switch card drew its radios anew on a pick and as its figures came, and the focus fell to the page; the
 * arrows moved nothing). It is one Tab stop, and the arrow keys move the choice and the focus with it, the ends wrapping,
 * past a choice that cannot be taken (widgets/carry.js `carryStep`): each radio takes its choice by its own click.
 * @param {Record<string, any>} attrs  its class and label
 */
function choiceGroup(attrs) {
  /** @type {HTMLElement} */
  const group = h("div", {
    ...attrs,
    role: "radiogroup",
    onkeydown: (/** @type {KeyboardEvent} */ e) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      const radios = radiosOf(group);
      const open = radios.filter(choosable);
      if (!open.length) return;
      e.preventDefault();
      const from = radios.find((r) => r.contains(/** @type {Node} */ (e.target))) || radios.find((r) => r.getAttribute("aria-checked") === "true");
      const id = carryStep(open.map(choiceOf), from ? choiceOf(from) : "", step);
      const next = open.find((r) => choiceOf(r) === id);
      next?.focus();
      next?.click();
    },
  });
  return group;
}

/**
 * A group's radios put in (`choiceGroup`), each naming its choice (`data-choice`): the one chosen is the group's Tab stop,
 * else the first that can be taken, and where one of its radios had the focus, the radio of the same choice has it again.
 * @param {HTMLElement} group @param {HTMLElement[]} radios
 */
function drawChoices(group, radios) {
  const had = typeof document === "undefined" ? null : document.activeElement;
  const was = had && group.contains(had) ? radiosOf(group).find((r) => r.contains(had)) : null;
  group.replaceChildren(...radios);
  const stop = radios.find((r) => r.getAttribute("aria-checked") === "true") || radios.find(choosable) || radios[0];
  for (const r of radios) r.setAttribute("tabindex", r === stop ? "0" : "-1");
  if (was) (radios.find((r) => choiceOf(r) === choiceOf(was)) || stop)?.focus({ preventScroll: true });
}

/**
 * A change as a card gets it, the server's `FileChange`: the file by its path in the folder, a unified patch, what it
 * adds and removes, and the rows the patch leaves out.
 * @typedef {{ file: string, patch: string, added: number, removed: number, created: boolean, deleted: boolean,
 *   every: boolean, omitted: number }} Change
 */

/**
 * A change a permission asks about (HarnessV3-ACP, AC3's drive D5): its file — the name, then the folder it is in —,
 * what it makes of the file and its line counts, over its diff: the plain rows at once, the rich ones (word-level,
 * highlighted, as the review pane draws them) once they load. A diff cut short says how many lines it left out.
 * @param {typeof h} mk @param {Change} c
 */
function changeBlock(mk, c) {
  const file = String(c.file || "");
  const at = file.lastIndexOf("/");
  const tag = c.created ? "New file" : c.deleted ? "Deleted" : c.every ? "Every occurrence" : "";
  const patch = String(c.patch || "");
  const diff = patch ? mk("div", { class: "ix-change-diff" }, diffView(patch.replace(/^--- [^\n]*\n\+\+\+ [^\n]*\n/, ""), { h: mk })) : null;
  if (diff) richDiff(patch, { unified: true }).then((el) => { if (el) diff.replaceChildren(el); }).catch(() => {});
  return mk("div", { class: "ix-change" },
    mk("div", { class: "ix-change-head", title: file },
      mk("span", { class: "ix-change-ic", html: ICONS.fileDiff }),
      mk("span", { class: "ix-change-name" }, at >= 0 ? file.slice(at + 1) : file),
      at > 0 ? mk("span", { class: "ix-change-dir" }, file.slice(0, at)) : null,
      tag ? mk("span", { class: "ix-change-tag" }, tag) : null,
      c.added || c.removed
        ? mk("span", { class: "zc-diff" },
            c.added ? mk("span", { class: "zc-diff-add" }, `+${c.added}`) : null,
            c.removed ? mk("span", { class: "zc-diff-del" }, `-${c.removed}`) : null)
        : null),
    diff,
    c.omitted ? mk("div", { class: "ix-change-more" }, `${c.omitted} more line${c.omitted === 1 ? "" : "s"} not shown`) : null);
}

/**
 * The permission block. A command shows whole, then why it asks (HarnessV3-Views V6-9); a change to a file as its file
 * and its diff (HarnessV3-ACP, AC3's drive D5). The question's words are written for clients that draw no card — a
 * command cut at 160 characters, a file by the path the call names, the way to answer in chat — so the block shows
 * them only for another call.
 * Allow and Always allow answer `{ allow: true }`; Deny answers `{ allow: false }` with its words, whatever they say — the
 * press decides, never the words (an "Okay, use pnpm" ran the call it denied, read for a yes).
 * Always allow in this chat (`paused.keeps`, d-allow) stands where the project offers no always-allow for the command:
 * its row says exactly what it keeps — the commands in code, or "this command" where that is the one shown above it or
 * too long for the row, the kept text then its title — and its press keeps them first (`onAlwaysInChat`), then allows.
 * A card handed no `onAlwaysInChat` has no such row: it could keep nothing.
 * @typedef {{ allow: boolean, words: string }} PermissionAnswer
 * @param {any} turn
 * @param {{ onAnswer: (a: PermissionAnswer) => void, onAlways?: (offer: import("../lib/labels.js").Offer) => void,
 *   onAlwaysInChat?: (keeps: import("../lib/labels.js").Keeps) => void }} cb
 * @param {{ h?: typeof h, look?: typeof secondLookView, writes?: boolean }} [o]  the element maker (a test's fake DOM);
 *   `look`: how a second look is drawn (a test's stand-in); `writes`: its answers carry `data-writes`, so a view-only
 *   device's page reads the ask and offers none of them (harness.css), as an agent's thread asks
 */
export function permissionBlock(turn, cb, { h: mk = h, look = secondLookView, writes = false } = {}) {
  const p = turn.paused || {};
  const answers = writes ? { "data-writes": "" } : {};
  // A review rule asks (SG-D13): the rule, and the Reviewer's lines on top; no Always allow.
  const review = typeof p.review === "string" && p.review ? reviewWords(p.review) : null;
  /** @type {Change[]} */
  const changes = Array.isArray(p.changes) ? p.changes : [];
  const left = Number(p.changesLeft) || 0;
  const words = p.command || changes.length ? p.reason : p.question;
  // The feedback is Deny's: the words the model reads instead of a bare "no". It shows while Deny is the choice.
  const feedback = mk("textarea", { class: "ix-feedback hidden", rows: "2", placeholder: "Tell the model what to do instead (optional)", ...answers });
  const list = choiceList(mk, feedback);
  // The chat's own always-row (d-allow), where the project's does not stand and the card can keep: what it keeps, in
  // the row's words.
  const keeps = cb.onAlwaysInChat && p.keeps?.commands?.length && !p.offer?.shape && !review && !p.always ? /** @type {import("../lib/labels.js").Keeps} */ (p.keeps) : null;
  const kept = keeps ? keepsWords(keeps, p.command) : null;
  // An agent that offers only to always allow it (`always`): Allow grants that, for the rest of its session.
  const options = mk("div", { class: "ix-options", role: "listbox", "aria-label": "Your answer", ...answers },
    p.always
      ? list.option("Allow always", "it runs calls like it without asking again this session", () => cb.onAnswer({ allow: true, words: "" }))
      : list.option("Allow", "only this time", () => cb.onAnswer({ allow: true, words: "" })),
    p.offer?.shape && !review && !p.always
      ? list.option("Always allow in this project", offerWords(p.offer), () => {
          cb.onAlways?.(p.offer);
          cb.onAnswer({ allow: true, words: "" });
        })
      : keeps && kept
        ? list.option("Always allow in this chat", inlineMarks(mk, kept.words), () => {
            cb.onAlwaysInChat?.(keeps);
            cb.onAnswer({ allow: true, words: "" });
          }, { title: kept.title })
        : null,
    list.option("Deny", "reject it for now", () => cb.onAnswer({ allow: false, words: feedback.value.trim() }), { words: true }));
  return list.arm(mk("div", { class: `ix-block perm${review ? " is-review" : ""}` },
    mk("div", { class: "ix-head" },
      mk("span", { class: "ix-head-ic", html: ICONS.shieldAlert }),
      "Permission required",
      p.tool ? mk("span", { class: "ix-origin" }, p.tool) : null,
      review ? mk("span", { class: "ix-rule", title: p.review }, "rule: review · ", mk("code", {}, review.pattern), review.shipped ? ` · ${review.shipped}` : null) : null),
    review ? look(p.look, { h: mk }).el : null,
    p.command ? mk("pre", { class: "ix-preview" }, p.command) : null,
    ...changes.map((c) => changeBlock(mk, c)),
    left ? mk("div", { class: "ix-change-more" }, `${left} more file${left === 1 ? "" : "s"} in this change`) : null,
    words ? mk("div", { class: "ix-reason" }, ...inlineMarks(mk, words)) : null,
    p.always && words !== p.question ? mk("div", { class: "ix-reason" }, ALWAYS_ONLY) : null,
    options,
    feedback,
    mk("div", { class: "ix-foot", ...answers },
      mk("span", { class: "ix-hint" }, "↑↓ to choose · Enter to confirm"),
      list.confirm)));
}

/**
 * A review rule as its card names it, from `describeRule`'s words — `bash(git push*--force*) review · Second look
 * before risky commands` —: its pattern, and the switch it is one of, where it is.
 * @param {string} said
 */
export function reviewWords(said) {
  const m = /^[^(]*\((.*)\) review(?: · (.+))?$/.exec(said);
  return m ? { pattern: m[1], shipped: m[2] || "" } : { pattern: said, shipped: "" };
}

/**
 * The input-required block, for an ask of kind question. With the model's choices (`paused.options`, TL-D11) they are
 * rows — its recommendation first — and Other… takes the developer's own words; without, a text box. Dismiss leaves
 * the answer to the composer.
 * @param {any} turn @param {{ onAnswer: (text: string) => void }} cb
 * @param {{ h?: typeof h }} [o]  the element maker (a test's fake DOM)
 */
export function inputBlock(turn, cb, { h: mk = h } = {}) {
  const p = turn.paused || {};
  const head = mk("div", { class: "ix-head" }, mk("span", { class: "ix-head-ic ask", html: ICONS.circleHelp }), "Input required");
  const reason = p.question ? mk("div", { class: "ix-reason" }, ...inlineMarks(mk, p.question)) : null;
  const dismiss = mk("button", { class: "ghost sm", type: "button", onclick: () => cb.onAnswer("") }, "Dismiss");
  const choices = Array.isArray(p.options) ? p.options : [];
  if (!choices.length) {
    const answer = mk("textarea", { class: "ix-feedback", rows: "2", placeholder: "Enter your answer..." });
    const submit = mk("button", { class: "primary sm", type: "button" }, "Submit");
    submit.addEventListener("click", () => { const t = answer.value.trim(); if (t) cb.onAnswer(t); });
    return mk("div", { class: "ix-block" }, head, reason, answer, mk("div", { class: "ix-foot" }, dismiss, submit));
  }
  const own = mk("textarea", { class: "ix-feedback hidden", rows: "2", placeholder: "Your answer, in your own words" });
  const list = choiceList(mk, own);
  const rows = mk("div", { class: "ix-options", role: "listbox", "aria-label": "Your answer" },
    ...choices.map((/** @type {any} */ o) => list.option(String(o.label), String(o.description || ""), () => cb.onAnswer(String(o.label)))),
    list.option("Other…", "answer in your own words", () => { const t = own.value.trim(); if (t) cb.onAnswer(t); }, { words: true, button: "Send" }));
  return list.arm(mk("div", { class: "ix-block" }, head, reason, rows, own,
    mk("div", { class: "ix-foot" }, mk("span", { class: "ix-hint" }, "↑↓ to choose · Enter to confirm"), dismiss, list.confirm)));
}

/**
 * What a card under a reply keeps of the person's, on its turn (timeline.js `keptOf`), so a card drawn again — the
 * turn's next lay-out, the chat drawn again, a fresh reading of the turn — stands as they left it: a pick, a resend or
 * an answer on its way. A reload starts it afresh.
 * @typedef {{ going?: Promise<unknown> | true }} BannerKept  `going`: its resend, sent or on its way
 * @typedef {{ chosen?: string | null, picked?: boolean, model?: string | null, carry?: string | null, shown?: boolean,
 *   work?: AskWork, going?: Promise<unknown> }} AskKept  the way chosen and whether the person picked it, the side model and
 *   the form picked, More ways open; `work`, its Compact and send running; `going`, another answer on its way
 * @typedef {{ chosen?: string | null, picked?: boolean, model?: string | null, weighing?: Promise<SwitchOptions | null>, going?: Promise<unknown> | true }} SwitchKept
 */
/**
 * A switch's side model picker (the page's `writerPickerFor`): its chip, what it names, and held while an answer is on
 * its way (`lock`, its reason; null lets it go), so the chip never names a model the answer did not send.
 * @typedef {{ el: HTMLElement, set: (name: string) => void, lock?: (why: string | null) => void }} WriterPicker
 *   the form chosen and whether the person picked it, the side model picked, the forms' weighing, Switch and send on its way
 * @typedef {{ plan?: { depth?: string }, banner?: BannerKept, ask?: AskKept, switch?: SwitchKept }} CardKept
 */

/**
 * The error banner: the one failure card (lib/failure.js), with the chat's ways on. `failure` is the message in its
 * two parts, where a failure in the one shape made it: the cause, then what it had done and what is kept; `detail`
 * what was said under it — a coding agent's own error, the body the server sent — in the card's fold. A turn its
 * coding agent's login refused offers Sign in (`onSignIn`, HarnessV3-ACP AC3-7), handed the banner's one resend for
 * the sign-in to send the turn again with. A send that was stopped to ask how to make room is no failure: the card
 * that asks draws it (`askCard`).
 * @param {string} message
 * @param {{ onRetry?: () => unknown, onDismiss?: () => void, detail?: string,
 *   failure?: { head?: string, more?: string } | null, onSignIn?: (resend: () => void) => void, kept?: BannerKept }} [cb]
 *   `kept`: its resend, kept on the turn (`CardKept`)
 */
export function errorBanner(message, cb = {}) {
  const kept = cb.kept || {};
  // One resend per banner: "Retry" and a sign-in's Send again send the same text again, so the first spends them
  // both — the sign-in sheet's too, which calls its resend from outside the banner —, and the banner drawn again too.
  /** @type {HTMLButtonElement[]} */
  const senders = [];
  let spent = false;
  /** A resend the page could not make — its chat's turn still runs, the send refused it before it went (false, or the
   *  words of why) — spends nothing: the buttons stand again. @param {unknown} went */
  const answered = (went) => {
    if (went !== false && typeof went !== "string") return;
    spent = false;
    delete kept.going;
    for (const b of senders) b.disabled = false;
  };
  /** What the resend came to, once it comes. @param {unknown} went */
  const follow = (went) => {
    if (went instanceof Promise) void went.then(answered, () => answered(false));
    else answered(went);
  };
  const once = (/** @type {(() => unknown) | undefined} */ fn) => () => {
    if (spent) return;
    spent = true;
    for (const b of senders) b.disabled = true;
    const went = fn?.();
    kept.going = went instanceof Promise ? went : true;
    follow(went);
  };
  const retry = cb.onRetry ? h("button", { class: "ghost sm f-retry", type: "button", "data-writes": "", onclick: once(cb.onRetry) }, "Retry") : null;
  const signIn = cb.onSignIn ? h("button", { class: "primary sm f-sign-in", type: "button", "data-writes": "", title: "Sign the agent in, then send the turn again", onclick: () => cb.onSignIn?.(once(cb.onRetry)) }, "Sign in") : null;
  for (const b of [retry, signIn]) if (b) senders.push(/** @type {HTMLButtonElement} */ (b));
  // A resend this banner's turn sent already, or still on its way: spent here too.
  if (kept.going) {
    spent = true;
    for (const b of senders) b.disabled = true;
    if (kept.going instanceof Promise) follow(kept.going);
  }
  // The words with their icon, then the buttons as one group: under a long message the group wraps whole.
  const card = failureCard(h, failureWords({ error: message, failure: cb.failure, detail: cb.detail }), {
    acts: [signIn, retry, cb.onDismiss ? h("button", { class: "ghost sm", type: "button", onclick: cb.onDismiss }, "Dismiss") : null].filter(Boolean),
    onCopy: (text) => void copyText(text, { what: "the error" }),
  });
  // Its buttons are held by its own resend: drawn again, another banner takes its place whole, from the resend kept
  // (the details' fold the draw keeps open, timeline.js `keepOpen`).
  card.setAttribute("data-self", "");
  return card;
}

/**
 * What a send was stopped to ask (HarnessV4_Tasks C26), as the server said it. `size`: what will read the session
 * cannot take it under the session's line. `cold`: the cache of what reads it has gone cold, so going on pays for all
 * of it again. `lost`: a coding agent keeps no session of the chat, so a new one starts from Filament's copy.
 * `refused`: the agent refused the copy a new session started from; nothing was compacted and nothing went on.
 * `switched`: the chat's last turn ran on another account or model, so this message starts a new session of it
 * (HarnessV4_Tasks A7; `switch` says from what to what). `summoned`: you brought the card up yourself (`/compaction`,
 * the owner's words of 10-18; the ring's Compact now…, proposal_ux D6), with the chat's figures as the ring shows them;
 * `sends`, a message waits to go once room is made; `midTurn`, a turn of Filament's loop runs, so room is made at its
 * next step.
 * `reads` is what will read the session and from where, `cache` its cache's clock, `tokens` what it would read of
 * `window`, against the session's line (`usable`); `why`, on `size`, is what does not fit, in the server's words, and
 * `carry` the form a switch's fresh session was weighed in — the answer sends it back —, and on `lost` the form the new
 * session carries the turns in (the owner's of 11-06), which the card lets you change; `moved`, on `lost`, the folder the
 * chat moved to (a worktree), where the agent starts its new session; `changes`, on `changed` and on a cold one, what
 * the chat sends ahead of its history that changed since it last sent it, in words; `from` and `to`, on `model`, the
 * model a coding agent's session ran on and the one it goes on with (the owner's of 12-19); `fresh` and `small`, on a
 * coding agent's `cold`, Start fresh after a cold cache on and the chat within the instant line whole (cache-clock.js
 * `ResumeQuestion`). `struck`: what Filament tried
 * first in the card's place where no card asks, and why each was not made (a summary failed, or one was paid already).
 * @typedef {{ kind: "size" | "cold" | "lost" | "changed" | "model" | "refused" | "switched" | "summoned", why?: string | null, sends?: boolean, midTurn?: boolean,
 *   reads?: { kind: "model" | "agent", name: string, from: "session" | "copy" } | null,
 *   cache?: { state: "warm" | "cold" | "none", idleMs: number, ttlMs: number, leftMs: number } | null,
 *   tokens?: number | null, estimated?: boolean, usable?: number | null, window?: number | null, switch?: SwitchAsk, maxInput?: number, forms?: Record<string, { tokens: number, whole: number, fixed: number }>,
 *   carry?: string, moved?: string, changes?: string[], ways?: string[], struck?: { by: string, why: string }[], range?: string, from?: string, to?: string,
 *   fresh?: boolean, small?: boolean }} Ask
 */

/**
 * A switch as the server asks about it (app/sessions/switch-question.js): each side's name and the model it was sent;
 * `account` where both are logins of the same agent, `sameModel` and the model stayed; `resumes` where the new side
 * still has its session of the chat and goes on in it, handed the turns it missed; `compacted` where the copy starts
 * from a compaction's summary; `suggested` the form a message sent past the card carries, `session` the session's own
 * (`context.carry`); `window`/`usable` the new side's window and line; `own` what that agent's own prompt and tools
 * take, where a turn measured it. `handoff`: what the model that answered last can write first — Filament's summary by
 * the loop's model (`summary`), or written by a coding agent in its session (`self`) —, by whom, and its cache's clock;
 * `side`: what the side model can write first, Filament's summary of its copy (`side`, the owner's of 11-27); `fold`:
 * into the loop, the instant fold Filament can make of its copy first, what it leaves and how many turns it folds.
 * `loop`: the new side is a model Filament calls, which reads the copy as composed (`held` its weight), so the card
 * offers Send as it is and the handoff, `suggested` naming one ("send", "handoff"); `fromAgent` where a coding agent
 * answered last. `pointer`: the copy starts where an agent compacted its own context and handed no summary over;
 * `sealed`, in words, what that left out, which stays in that agent's session unless the handoff that `holds` it writes
 * it first. `small`: the turns since the copy's head weigh within the instant line as they stand, so the chat goes so.
 * @typedef {{ way: "summary" | "self" | "side", by: string, cache: { state: "warm" | "cold" | "none", idleMs: number, ttlMs: number, leftMs: number } | null, holds?: true }} Handoff
 * @typedef {{ from: { upstream: string, name: string, model: string | null }, to: { upstream: string, name: string, model: string | null },
 *   account: boolean, sameModel: boolean, resumes?: boolean, compacted: boolean, pointer?: boolean, range?: string, sealed?: string, suggested: string, session: string,
 *   window: number | null, usable: number | null, maxInput?: number, own: number | null, handoff?: Handoff | null, side?: Handoff | null,
 *   fold?: { after: number, turns: number, instant?: boolean } | null, loop?: boolean,
 *   fromAgent?: boolean, answeredBefore?: boolean, held?: number | null, small?: boolean }} SwitchAsk
 */

/**
 * The question a turn was stopped with: from its refusal's body (`switchQuestion`, `resumeQuestion`,
 * `needsCompaction`), or — a seed its agent refused while the session asks first — from its facts (`needsRoom`). Null:
 * the turn asks nothing.
 * @param {any} errorBody @param {any} facts
 * @returns {Ask | null}
 */
export function askOf(errorBody, facts) {
  const forms = errorBody?.forms ? { forms: errorBody.forms } : {};
  const struck = Array.isArray(errorBody?.struck) && errorBody.struck.length ? { struck: errorBody.struck.map((/** @type {any} */ x) => ({ by: String(x?.by || ""), why: String(x?.why || "") })) } : {};
  const s = errorBody?.switchQuestion;
  if (s) return { ...forms, ...struck, kind: "switched", switch: s, usable: s.usable ?? null, window: s.window ?? null };
  const q = errorBody?.resumeQuestion;
  if (q) return { ...forms, ...struck, ...(Array.isArray(q.ways) ? { ways: q.ways } : {}), ...(q.maxInput != null ? { maxInput: q.maxInput } : {}), kind: q.why === "lost" ? "lost" : q.why === "changed" ? "changed" : q.why === "model" ? "model" : "cold", ...(q.why === "model" && q.from && q.to ? { from: String(q.from), to: String(q.to) } : {}), ...(q.why === "cold" && q.fresh ? { fresh: true, ...(q.small ? { small: true } : {}) } : {}), reads: q.reads || null, cache: q.cache || null, tokens: q.held ?? null, estimated: !!q.estimated, usable: q.usable ?? null, window: q.window ?? null, ...(q.moved ? { moved: String(q.moved) } : {}), ...(q.why === "lost" && q.carry ? { carry: String(q.carry) } : {}), ...(Array.isArray(q.changes) && q.changes.length ? { changes: q.changes.map(String) } : {}), ...(q.range ? { range: String(q.range) } : {}) };
  if (errorBody?.needsCompaction)
    return { ...struck, kind: "size", why: errorBody.why || null, reads: errorBody.reads || null, cache: errorBody.cache || null, tokens: errorBody.sentTokens ?? null, estimated: errorBody.estimated !== false, usable: errorBody.usable ?? null, window: errorBody.window ?? null, ...(errorBody.carry ? { carry: String(errorBody.carry) } : {}) };
  return facts?.needsRoom ? { kind: "refused" } : null;
}

/**
 * The page's turns as a way on sends a turn's message again (the card's answers, Retry, a waiting row's own send): a
 * message stopped to ask is on no record, nor is one that waited for the chat, or was withdrawn while it waited
 * (history.js `unsent`, `stoppedToAsk`), so its row goes, and the turn sent now stands in its place — one message, with no card or
 * waiting row left behind, as a reload shows it. A turn on record (a seed its agent refused, a failure) stays. Null where nothing goes.
 * @param {any[]} turns @param {any} turn
 * @returns {any[] | null}
 */
export function withoutAsked(turns, turn) {
  return turn && unsent(turn) && turns.includes(turn) ? turns.filter((t) => t !== turn) : null;
}

/**
 * The card's facts, each a short line: what will read the session and from where, how much of which window against
 * the line, and its cache — warm with the time left, cold with how long it sat and how long the cache lasts, or none
 * where the model's replies cached nothing. A switch's (HarnessV4_Tasks A7): the new side's window and line, and what
 * its agent's own prompt and tools take. A fact the server did not say is left out.
 * @param {Ask} ask
 * @returns {string[]}
 */
export function askFacts(ask) {
  const out = [];
  // What Filament tried first in the card's place, and why it was not made (the lead's Q1).
  const tried = (ask.struck || []).map((x) => `Not made first: ${x.by} (${x.why})`);
  // Where the copy starts at a coding agent's own compaction (the lead's X12 D4).
  const range = ask.switch?.range || ask.range;
  const held = range ? [`The copy holds ${range}`] : [];
  const s = ask.switch;
  if (s) {
    if (ask.window) out.push(`${toNamed(s)}'s window: ${fmt.n(ask.window)} tokens${ask.usable ? ` · the line is at ${fmt.n(ask.usable)}` : ""}`);
    if (s.own && !s.resumes) out.push(`Its own prompt and tools take ≈${fmt.n(s.own)}`);
    return [...out, ...held, ...tried];
  }
  const r = ask.reads;
  if (r) out.push(r.kind !== "agent" ? `Read by ${r.name}` : r.from === "session" ? `Read by ${r.name}, in its own session` : `Read by ${r.name}, in a new session started from Filament's copy`);
  if (ask.tokens != null && ask.window) out.push(`${ask.estimated ? "≈" : ""}${fmt.n(ask.tokens)} of ${fmt.n(ask.window)} tokens${ask.usable ? ` · the line is at ${fmt.n(ask.usable)}` : ""}`);
  const c = ask.cache;
  if (c?.state === "warm") out.push(`Cache warm · ${spanWords(c.leftMs)} left`);
  else if (c?.state === "cold") out.push(`Cache cold · idle ${spanWords(c.idleMs)}, it lasts ${spanWords(c.ttlMs)}`);
  else if (c?.state === "none") out.push("No cache · its replies cached nothing");
  return [...out, ...held, ...tried];
}

/**
 * A way to make room as the card offers it (widgets/compaction.js `askChoices`).
 * @typedef {import("../widgets/compaction.js").WayChoice} WayChoice
 */

/**
 * What the card lists: the ways; `writable` where a side model can be picked for this once (`writer`: the side model
 * that writes now, "" where none can); `same`: the chat's own model, which writes the same model's summary;
 * `agentName`: the coding agent the session runs on, where it runs on one — the card's sentence names it. `range`:
 * where the copy starts at a coding agent's own compaction, in the plan's words (the lead's X12 D4).
 * @typedef {{ ways: WayChoice[], writable?: boolean, writer?: string, same?: string, agentName?: string, range?: string }} AskOptions
 */

/**
 * A Compact and send under way, as the card keeps it (HarnessV4_Tasks U11): what it comes to — false, or the words of
 * why it could not go, gives the card back — and the card's sentence while it runs. The page keeps it with its turn,
 * so a card drawn again meanwhile (a chat switched away from and back) shows it running.
 * @typedef {{ done: Promise<unknown>, words: string }} AskWork
 */

/**
 * Who makes room by a way, and what it does, as the card says it (HarnessV4_Tasks U11): "Claude Code" · "compact the
 * chat" · "is compacting the chat". A summary Filament has written — the same model's or a side model's, the session's
 * own `summary` — is its writer's, by the model's name; in a coding agent's session the agent then starts a fresh
 * session from what Filament's way leaves. The instant fold, which calls no model, is Filament's.
 * @param {string | null | undefined} id
 * @param {{ agentName?: string, agent?: boolean, writer?: string }} [o]
 * @returns {{ who: string, does: string, doing: string }}
 */
export function wayDoes(id, { agentName = "The agent", agent = false, writer = "" } = {}) {
  const by = writer ? prettyModel(writer) : "Filament";
  const fresh = agent ? ` for a fresh ${agentName} session` : "";
  if (id === "way:own") return { who: agentName, does: "compact the chat", doing: "is compacting the chat" };
  if (id === "way:self") return { who: agentName, does: "write a summary and start fresh from it", doing: "is writing a summary of the chat" };
  if (id === "same" || id === "side" || id === "summary") return { who: by, does: `summarize everything${fresh}`, doing: `is summarizing everything${fresh}` };
  if (id === "fold") return { who: "Filament", does: `fold the tool calls away, one line each${fresh}`, doing: `is folding the tool calls away${fresh}` };
  return { who: "Filament", does: "make room", doing: "is making room" };
}

/** The form a lost session's fresh one carries the turns in, in its words; null where none was named. @param {Ask} ask */
const carriedForm = (ask) => (ask.kind === "lost" && ask.carry ? CARRY_WORDS.find((x) => x.id === ask.carry) || null : null);

/**
 * Why the card asks, in one plain clause, from the server's figures (HarnessV4_Tasks U11): the chat past the line and
 * by how much; a fresh agent session's copy past it; no room left for a reply; a cold cache and what going on reads
 * again; a session the agent no longer keeps. Null where the figures did not come, and for a seed its agent refused —
 * the server's own words say those.
 * @param {Ask} ask
 * @returns {string | null}
 */
export function askReason(ask) {
  const held = ask.tokens != null ? `${ask.estimated ? "≈" : ""}${tok(ask.tokens)}` : "";
  const name = ask.reads?.name || "";
  if (ask.kind === "size") {
    if (ask.tokens == null) return null;
    if (ask.usable && ask.tokens < ask.usable) return ask.window ? `This chat leaves no room for a reply in its ${tok(ask.window)} window` : null;
    const line = ask.usable ? `your ${tok(ask.usable)} line` : "your line";
    if (ask.reads?.kind === "agent" && ask.reads.from === "copy") return `${name || "The agent"} starts fresh from Filament's copy of the chat, and the copy is past ${line} (${held})`;
    return `This chat is past ${line} (${held})`;
  }
  const changed = ask.changes?.length ? ask.changes.join("; ") : "";
  if (ask.kind === "cold") {
    const idle = Number(ask.cache?.idleMs) > 0 ? ` ${spanWords(Number(ask.cache?.idleMs))}` : "";
    return `This chat sat idle${idle} and ${name || "the model"}'s cache has gone cold, so going on reads ${held ? `all ${held}` : "all of it"} again at full price${changed ? ` — and what it sends ahead of its history changed: ${changed}` : ""}`;
  }
  // What the chat sends ahead of its history changed (Filament updated, an MCP server, a tool switched): a coding
  // agent's session that goes on can keep what it already loaded in its old form; the loop writes the whole history to
  // its cache again.
  if (ask.kind === "changed") {
    const what = changed || "Filament's words or tools";
    return ask.reads?.kind === "agent"
      ? `What ${name || "the agent"} is given ahead of this chat changed — ${what} — and in the session it goes on in, what it already loaded can keep its old form`
      : `What this chat sends ahead of its history changed — ${what} — so going on writes ${held ? `all ${held}` : "all of it"} to ${name || "the model"}'s cache again`;
  }
  // The same coding agent's session goes on with another model, which reads nothing of the old one's cache.
  if (ask.kind === "model")
    return `You changed ${name || "the agent"}'s model${ask.from && ask.to ? ` from ${ask.from} to ${ask.to}` : ""}, and no model reads another's cache, so going on writes ${held ? `all ${held}` : "all of it"} to the new model's cache${changed ? ` — and what it sends ahead of its history changed: ${changed}` : ""}`;
  if (ask.kind === "lost") {
    const form = carriedForm(ask);
    const copy = `Filament's copy${form ? ` as ${form.name}` : ""}${held ? ` (${held})` : ""}, with nothing cached`;
    return ask.moved ? `This chat moved to ${ask.moved}, so ${name || "the agent"} starts a new session there from ${copy}` : `${name || "The agent"} no longer has a session of this chat, so it starts a new one from ${copy}`;
  }
  // Brought up by you (`/compaction`): what the chat holds, against its line.
  if (ask.kind === "summoned") {
    if (!held) return "This chat's size is not counted yet";
    return ask.usable ? `This chat holds ${held} of your ${tok(ask.usable)} line` : ask.window ? `This chat holds ${held} of its ${tok(ask.window)} window` : `This chat holds ${held}`;
  }
  return null;
}

/**
 * The card's one sentence (HarnessV4_Tasks U11): why it asks, then what its main answer does — "This chat is past
 * your 400K line (408K), so Claude Code will compact the chat before your message goes." A cold cache or a lost
 * session asks the server's question with the way in it. Before the ways come, room is made by the session's own way;
 * where the figures did not come, the server's words of what does not fit — and for a seed its agent refused, the
 * failure's — stand alone.
 * @param {Ask} ask @param {{ who: string, does: string } | null} way  what Compact and send does now
 * @param {string} message
 */
export function askSentence(ask, way, message) {
  const reason = ask.kind === "refused" ? null : askReason(ask);
  if (!reason) return ask.why || message;
  if (ask.kind === "lost" && ask.ways?.length === 0) return `${reason}. Choose how much of the chat to carry over.`;
  if (ask.kind === "cold" || ask.kind === "lost" || ask.kind === "changed" || ask.kind === "model") return `${reason}. Send it as it is, or ${way ? `let ${way.who} ${way.does} first` : "make room first"}?`;
  if (ask.kind === "summoned" && ask.midTurn) return `${reason}. The turn is running: at its next step its older rounds fold into one summary, the newest stay whole.`;
  if (ask.kind === "summoned") return `${reason}. ${way ? `${way.who} will ${way.does}` : "Room is made"}${ask.sends ? " before your message goes" : ""}.`;
  return `${reason}, so ${way ? `${way.who} will ${way.does}` : "room is made"} before your message goes.`;
}

/**
 * The flag under a turn stopped to ask (HarnessV4_Tasks U11; it said "not sent", in the warning's yellow): what its
 * message waits for — room, or the person's answer to the card above.
 * @param {Ask} ask
 */
export const askFlag = (ask) => (ask.kind === "size" || ask.kind === "refused" ? "waits for room" : "waits for your answer");

/** The sentence on a card whose Compact and send runs; `sends`, a message waits for it. @param {{ who: string, doing: string } | null} way @param {boolean} [sends] */
const workWords = (way, sends = true) => `Making room${way ? `: ${way.who} ${way.doing}` : ""}.${sends ? " Your message goes when it's done." : ""}`;

/**
 * The card's title, the question it asks (proposal_ux §4.12 step 3): before a message that waits, or — brought up by
 * you with none — now, or while a turn runs.
 * @param {Ask} ask
 */
export function askTitle(ask) {
  if (ask.kind === "lost" && ask.ways?.length === 0) return "What should the agent carry into its new session?";
  if (ask.kind === "changed") return "Update the session before this message?";
  if (ask.kind === "model") return "Make room before the new model reads the chat?";
  if (ask.kind !== "summoned" || ask.sends) return "Make room before this message?";
  return ask.midTurn ? "Make room while the turn runs?" : "Make room now?";
}

/**
 * The card's question in a line, as the left bar's Now says it while the card waits (the owner's of 11-01): a switch's
 * is its Switch and send, any other's its title. @param {Ask} ask
 */
export const askQuestion = (ask) => (ask.kind === "switched" ? "Switch and send?" : askTitle(ask));

/** Whether what the chat holds is at its line or past it, where both are counted. @param {Ask} ask */
const pastLine = (ask) => ask.tokens != null && ask.usable != null && ask.tokens >= ask.usable;

/**
 * What sending as it is does, on its row: a cold cache read again at full price, a lost session started from all of
 * Filament's copy, or — the message you held on a card you brought up — the message going now with nothing compacted,
 * the agent's or the loop's own making room left to the turn; past the line, the chat still makes room before it goes,
 * or asks again where it asks before making room (`context.compaction.mode`).
 * @param {Ask} ask @param {string} agentName  "" for Filament's loop
 */
export function asIsLine(ask, agentName) {
  if (ask.kind === "cold") return "Going on reads all of it again, at full price.";
  if (ask.kind === "lost") {
    // The form it carries, said — "all of Filament's copy" was said of a Words copy that left every tool's output out.
    const form = carriedForm(ask);
    return form ? `${agentName || "The agent"} starts its new session from Filament's copy as ${form.name}: ${form.line}.` : `${agentName || "The agent"} starts its new session from all of Filament's copy.`;
  }
  if (ask.kind === "changed") return agentName ? `${agentName} goes on in its session; what it already loaded there can keep its old form.` : "Going on writes all of it to the cache again, at a write's price.";
  if (ask.kind === "model") return `${agentName || "The agent"} goes on in its session with the new model, which writes all of it to its cache, at a write's price.`;
  if (pastLine(ask)) return "Past your line, the chat still makes room its own way before your message goes — or asks again, where it asks first.";
  return `Your message goes now, nothing compacted — ${agentName ? `${agentName} may compact by itself mid-turn` : "the turn makes room at your line by itself"}.`;
}

/** The id of Send it as it is among the ways. */
const SEND = "send";

/**
 * The card that asks before a message is sent (HarnessV4_Tasks C26), in place of the error banner on a turn the server
 * stopped to ask — a question in the compaction's colour, not a failure. Laid out as proposal_ux §4.12 step 3 draws it
 * (phase 3): its question and one sentence — why it asks and what the chosen way does (`askSentence`) —, then the ways
 * themselves, each a choice with what it does and costs, its tag (Recommended, Costly), and on its right what it
 * leaves and how long it takes: Send it as it is first where the cache has gone cold or the session is lost (the
 * owner's rules of 10-31), chosen first there as Filament answers where no card asks (lib/card-picks.js `askPick`),
 * then the main ones in the order they came (`WayChoice.main`: the agent's own, then the
 * three kinds — the same model, a side model, the instant fold), Send it as it is after them where you held the
 * message, then the rest under More ways with the way to stop being asked. Under the ways, for this compaction only,
 * the side model that writes its summary (`writerPicker`) — nothing is written to the session. At its foot what the
 * card knows (`askFacts`), Not now, and the one act: Compact and send, Compact, or Send, by the way chosen. Pressed, the card turns into its own progress: who makes room, then the compaction's steps,
 * clock and bar as the Compacting row says them (`watch`), with its Stop; one that went leaves the card to the message
 * sent again, one that could not gives the card back, with why on it. Brought up by you (`/compaction`, Compact now…:
 * `summoned`), it has no way to stop being asked; while a turn runs (`midTurn`) its one act folds that turn's older
 * rounds at its next step. A lost session's card lists, under its sentence, the forms its new session can carry the
 * turns in, each weighed (`carryOptions`, `carryChoices`; the owner's of 11-06): the fullest that fits marked and chosen
 * (`carryPick`), and one picked goes with the answer — Send it as it is, or Compact and send (`carry`) — while the sentence, the Send row and the
 * facts weigh it.
 * @param {string} message
 * @param {Ask} ask
 * @param {{ options?: (once: { model?: string } | null) => Promise<AskOptions | null>,
 *   writerPicker?: (onPick: (name: string) => void) => { el: HTMLElement, set: (name: string) => void } | null,
 *   carryOptions?: () => Promise<{ ways: CarryChoice[] } | null>,
 *   onCompact?: (choice: string | null, once: { model?: string } | null, carry?: string) => unknown,
 *   onSendAsIs?: (carry?: string) => unknown, onNeverAsk?: (carry?: string) => unknown, onDismiss?: () => void,
 *   watch?: (paint: (p: import("./compacting.js").CompactionProgress | null, o?: { onStop?: (() => any) | null, stopTitle?: string }) => void) => () => void,
 *   pending?: AskWork | null, onWorking?: (w: AskWork) => void, kept?: AskKept }} [cb]  an answer that resolves false, or
 *   to the words of why it could not go, gives the card back; `pending`, a Compact and send of this turn's still running;
 *   `kept`, the person's picks and an answer on its way, kept on the turn (`CardKept`)
 */
export function askCard(message, ask, cb = {}) {
  const kept = cb.kept || {};
  const cold = ask.kind === "cold" || ask.kind === "lost";
  // What the chat sends ahead changed: a compaction is recommended, Send it as it is after the ways.
  const changed = ask.kind === "changed";
  // A coding agent's session goes on with another model: a handoff's order recommends (`modelPick`), and its switch is
  // Settings › Experimental › Ask before a handoff, as a switch's is.
  const model = ask.kind === "model";
  // A coding agent's cold session with Start fresh after a cold cache on, past the instant line: room made on Filament's
  // copy is recommended, from which a fresh session starts (`coldPick`).
  const fresh = ask.kind === "cold" && !!ask.fresh && !ask.small;
  // Brought up by you: its act sends only where a message waits, and it asks nothing to stop.
  const summoned = ask.kind === "summoned";
  const sends = !summoned || !!ask.sends;
  const midTurn = summoned && !!ask.midTurn;
  // Send it as it is: where the message could go so — a cold cache, a lost session, what it sends ahead changed, a
  // model change, a message you held.
  const canSend = !!cb.onSendAsIs && (cold || changed || model || (summoned && sends));
  // With the ways listed it is one of them; with none to list, a button beside the act.
  const listed = !!cb.options && !midTurn;
  /** @type {AskOptions | null} */
  let opts = null;
  /** Whether the person picked a way, so a reweigh never moves their pick. */
  let picked = !!kept.picked;
  // After a break and for a lost session, Send it as it is comes first, chosen and tagged Recommended, the ways after it
  // untagged but Costly (the owner's of 12-07): the answer Filament gives where no card asks (lib/card-picks.js
  // `askPick`, which weighs no plan for these) — but where a cold session starts fresh (`fresh`). Otherwise the way
  // recommended, once the ways come.
  const sendsFirst = canSend && !fresh && (ask.kind === "cold" || ask.kind === "lost") && askPick(ask.kind, { plan: null, agent: false, now: 0, fresh: !!ask.fresh, small: !!ask.small }) === "send";
  /** The way chosen: an id of the ways, SEND, or null — the session's own way, before the ways come. @type {string | null} */
  let chosen = picked ? kept.chosen ?? null : sendsFirst ? SEND : null;
  /** The way chosen, kept where it is the person's. @param {string | null} id */
  const choose = (id) => {
    chosen = id;
    if (picked) kept.chosen = id;
  };
  /** The ways the card shows first, kept as they came so a pick never moves a row. @type {Set<string>} */
  const first = new Set();
  /** The side model chosen on the card. @type {{ model: string | null }} */
  const once = { model: kept.model ?? null };
  const onceNow = () => (once.model == null ? null : { model: once.model });
  // A lost session's new one carries the turns in a form: the card weighs each, the server's own chosen first.
  const carries = ask.kind === "lost" && !!cb.carryOptions;
  /** The form the new session carries: the one picked, else the fullest that fits once the forms are weighed
   *  (`carryChoices`), the server's own until then. @type {string | null} */
  let carry = ask.kind === "lost" ? kept.carry || null : null;
  /** @type {CarryChoice[]} */
  let forms = [];
  /** The question as the form picked weighs it: the sentence, the Send row and the facts say that form's size. @returns {Ask} */
  const askNow = () => (!carry || carry === ask.carry ? ask : { ...ask, carry, tokens: forms.find((x) => x.id === carry)?.tokens ?? null });
  /** The form picked, where it is not the server's own: Send it as it is sends it, so the server's own keeps its why. */
  const carryOut = () => (carry && carry !== ask.carry ? carry : undefined);
  /** What the act does now, in the card's words — a side model's reading that is the instant fold, the fold's; null
   *  before the ways come and for Send. */
  const wayNow = () => {
    if (!chosen || chosen === SEND) return null;
    const o = opts?.ways.find((x) => x.id === chosen);
    const writer = chosen === "same" ? opts?.same ?? "" : once.model ?? opts?.writer ?? "";
    return wayDoes(o?.folds ? "fold" : chosen, { agentName: opts?.agentName || "The agent", agent: !!opts?.agentName, writer });
  };
  const msg = h("span", { class: "ix-error-msg" });
  /** Why the last answer could not go, on the card it gave back. */
  const note = h("span", { class: "ix-ask-note hidden" });
  /** A compaction under way: its steps, clock and bar, with its Stop. */
  const work = h("div", { class: "ix-ask-work hidden" });
  /** @type {HTMLButtonElement[]} */
  const answers = [];
  let spent = false;
  let running = false;
  /**
   * An answer: pressed once, every answer waits; `works`, it makes room first and the card shows it running.
   * @param {() => unknown} fn @param {boolean} works
   */
  const go = (fn, works) => {
    if (spent) return;
    spent = true;
    for (const x of answers) x.disabled = true;
    note.classList.add("hidden");
    const done = Promise.resolve(fn());
    if (works) {
      /** @type {AskWork} */
      const w = { done, words: workWords(wayNow(), sends) };
      cb.onWorking?.(w);
      run(w);
      return;
    }
    // An answer that could not go (a turn running, its setting not written) gives the card back, said where it
    // failed; one that went takes the card with its row (`withoutAsked`). A card drawn meanwhile waits on it too.
    kept.going = done;
    follow(done);
  };
  /** What an answer on its way came to, once it comes. @param {Promise<unknown>} done */
  const follow = (done) => void done.then((went) => { if (went === false || typeof went === "string") back(went); }, () => back(false));
  /** @param {string} cls @param {string} label @param {string} title @param {() => void} onclick */
  const button = (cls, label, title, onclick) => {
    const b = /** @type {HTMLButtonElement} */ (h("button", { class: cls, type: "button", title, onclick: () => { if (!b.disabled) onclick(); } }, label));
    answers.push(b);
    return b;
  };
  // Compact and send sends the form the card shows, the server's own too: once Filament has made room the session
  // starts from its compaction, no longer a lost one, and would carry the chat's own form (the review of 8bcb358fc).
  const compactNow = () => cb.onCompact?.(chosen, chosen && !/^way:/.test(chosen) ? onceNow() : null, carry || undefined);
  const sendNow = () => cb.onSendAsIs?.(carryOut());
  /** The way Compact takes where none is picked: the recommended, else the first that can run, a fold past the instant
   *  line never (`over`). */
  const compactWay = () => {
    const open = (opts?.ways || []).filter((o) => !o.disabled);
    return (open.find((o) => o.recommended) || open.find((o) => !o.over))?.id || null;
  };
  // After an update, a model change or a break that starts fresh with no way recommended (no instant fold within its
  // line, no side model), Send it as it is is the card's Recommended, as it is the answer Filament gives where no card
  // asks (lib/card-picks.js `askPick`).
  const sendsBest = () => (changed || model || fresh) && canSend && !!opts && !opts.ways.some((o) => o.recommended && !o.disabled);
  // The one act, by the way chosen.
  const act = cb.onCompact
    ? button("primary sm ix-ask-act", "", "", () => {
        if (chosen === SEND && cb.onSendAsIs) go(sendNow, false);
        else if (cb.onCompact) go(compactNow, true);
      })
    : null;
  const asIs = canSend && !listed && cb.onSendAsIs ? button("ghost sm", "Send as it is", "Send your message now, the chat as it stands", () => go(sendNow, false)) : null;
  const never = summoned || model || !cb.onNeverAsk
    ? null
    : changed
      ? button("ghost sm", "Just send from now on", "From now on this chat sends as it is when what it sends ahead of its history changed, without asking — this message first. Switch it back: How earlier turns are kept › After an update", () => cb.onNeverAsk && go(cb.onNeverAsk, false))
    : cold
      ? button("ghost sm", "Just send from now on", "From now on this chat sends as it is when its cache has gone cold, without asking — this message first. Switch it back: How earlier turns are kept › Back after a break", () => cb.onNeverAsk && go(() => cb.onNeverAsk?.(carryOut()), false))
      : button("ghost sm", "Just do it from now on", "From now on this chat makes room by itself when it is full, and sends — this message first. Switch it back: How earlier turns are kept › Then", () => cb.onNeverAsk && go(cb.onNeverAsk, false));
  // A message not sent goes back to the box with its files — one the card stopped (the owner's of 11-01: "it should
  // return back into composer with everything"), one you held; a turn on record (a seed its agent refused) stays, the
  // card closed.
  const notNow = cb.onDismiss ? button("ghost sm", "Not now", ask.kind !== "refused" && sends ? "Close the card: your message goes back to the box" : "Close the card", () => cb.onDismiss?.()) : null;
  const closeX = cb.onDismiss ? h("button", { class: "ghost icon ix-ask-x", type: "button", "aria-label": "Not now", html: ICONS.x, onclick: () => { if (!spent) cb.onDismiss?.(); } }) : null;
  /** The act's words and whether it can go, by the way chosen. */
  const paintAct = () => {
    if (!act) return;
    act.textContent = chosen === SEND ? "Send" : midTurn ? "Compact at its next step" : sends ? "Compact and send" : "Compact";
    act.setAttribute("title", chosen === SEND ? "Send your message now, the chat as it stands" : midTurn ? "The turn folds its older rounds into one summary at its next step" : sends ? "Make room the way chosen, then send your message" : "Make room the way chosen");
    const ways = opts?.ways || [];
    // With ways listed and none that can run now, there is nothing to compact by: each listed way says why.
    if (!spent) act.disabled = chosen !== SEND && ways.length > 0 && !ways.some((o) => !o.disabled && o.id === chosen);
  };

  const waysEl = choiceGroup({ class: "ix-choices ix-ask-ways", "aria-label": "How to make room" });
  // While the ways are weighed — the chat composed, each way's fold or summary sized and timed, which can take seconds
  // on a long chat — a spinner says so where they will stand (the owner's of 12-02: "either show a spinner or something
  // so users get to wait on it"), and again under the ways a side model picked here weighs anew.
  const weighingWords = h("span", {});
  const weighing = h("div", { class: "tk-wait ix-ask-weighing hidden", role: "status" }, h("span", { class: "tk-spin", "aria-hidden": "true", html: ICONS.loader }), weighingWords);
  /** The spinner on, with what it weighs, or off. @param {boolean} on */
  const weighingNow = (on) => {
    weighingWords.textContent = opts ? `Weighing the ways again for ${once.model || "the side model picked"}…` : "Weighing the ways: what each leaves, costs and takes…";
    weighing.classList.toggle("hidden", !on);
  };
  const restEl = choiceGroup({ class: "ix-choices ix-ask-ways", "aria-label": "More ways to make room" });
  const picker = cb.writerPicker && !midTurn
    ? cb.writerPicker((name) => {
        if (!name || name === (once.model ?? opts?.writer ?? "")) return;
        once.model = kept.model = name;
        load();
      })
    : null;
  if (picker && once.model != null) picker.set(once.model);
  /** The ways the side model picked here serves. */
  const writerFor = h("span", { class: "ix-ask-hint" });
  const writerRow = h("label", { class: "ix-ask-field hidden" }, "Side model", picker ? picker.el : null, writerFor);
  const onceEl = h("div", { class: "ix-ask-once hidden", title: "For this compaction only: nothing is saved to the chat's settings" },
    h("div", { class: "ix-ask-head" }, h("span", { class: "ix-ask-lead" }, "For this compaction only"), h("span", { class: "ix-ask-hint" }, "nothing is saved to the chat's settings")),
    writerRow);
  let shown = !!kept.shown;
  const moreEl = h("div", { class: `ix-ask-more${shown ? "" : " hidden"}` }, restEl, never ? h("div", { class: "ix-ask-never" }, h("span", { class: "ix-ask-hint" }, "Or stop being asked:"), never) : null);
  const more = h("button", {
    class: "ghost sm ix-ask-toggle hidden", type: "button", "aria-expanded": shown ? "true" : "false",
    onclick: () => {
      if (running) return;
      shown = kept.shown = !shown;
      more.setAttribute("aria-expanded", shown ? "true" : "false");
      moreEl.classList.toggle("hidden", !shown);
    },
  });
  const factsEl = h("span", { class: "ix-ask-facts" });
  const paintFacts = () => factsEl.replaceChildren(...askFacts(opts?.range && !ask.range ? { ...askNow(), range: opts.range } : askNow()).map((f) => h("span", { class: "ix-ask-fact" }, f)));
  const acts = h("span", { class: "ix-error-acts" }, asIs, notNow, act);
  const foot = h("div", { class: "ix-ask-foot" }, factsEl, acts);
  const formsEl = choiceGroup({ class: "ix-choices", "aria-label": "What the new session carries" });
  const carryEl = h("div", { class: "ix-ask-carry hidden" }, h("span", { class: "ix-ask-lead" }, "The new session carries the turns as"), formsEl);
  /** The forms, each with what it weighs; the server's own tagged Default. */
  const paintForms = () => {
    carryEl.classList.toggle("hidden", !forms.length);
    drawChoices(formsEl, forms.map((o) => h("button", {
      class: `ix-choice${o.id === carry ? " is-on" : ""}`,
      type: "button",
      role: "radio",
      "data-choice": o.id,
      "aria-checked": o.id === carry ? "true" : "false",
      ...(o.title ? { title: o.title } : {}),
      onclick: () => {
        if (spent || o.id === carry) return;
        carry = kept.carry = o.id;
        // A form past the line has room made before the message goes: Compact leads (the hunt of carry-card).
        if (!o.fits && chosen === SEND) choose(compactWay() || SEND);
        paint();
      },
    }, h("b", {}, o.label), o.sub ? h("span", {}, o.sub) : null, o.recommended ? h("span", { class: "ix-choice-tag" }, "Default") : null)));
  };
  const say = () => {
    const a = askNow();
    msg.textContent = chosen === SEND ? `${askReason(a) || message}. ${summoned && pastLine(a) ? asIsLine(a, "") : "Your message goes now, as it is."}` : askSentence(a, wayNow(), message);
  };
  /** Pick a way. @param {string} id */
  const pick = (id) => {
    if (spent) return;
    picked = kept.picked = true;
    choose(id);
    paint();
  };
  /** A way's tag: Recommended goes to Send it as it is where it comes first (`sendsFirst`). @param {WayChoice} o */
  const tagOf = (o) => (sendsFirst && o.tag === "Recommended" ? "" : o.tag);
  /** A way as a row: a choice, its name and what it does — or why it cannot run now — and what it costs; on its right
   *  what it leaves and how long it takes. @param {WayChoice} o */
  const wayRow = (o) => h("button", {
    class: `ix-choice ix-way${o.id === chosen ? " is-on" : ""}${o.disabled ? " is-off" : ""}`,
    type: "button",
    role: "radio",
    "data-choice": o.id,
    "aria-checked": o.id === chosen ? "true" : "false",
    ...(o.disabled ? { "aria-disabled": "true" } : {}),
    ...(o.sub ? { title: o.sub } : {}),
    onclick: () => { if (!o.disabled) pick(o.id); },
  },
    h("span", { class: "ix-way-dot", "aria-hidden": "true" }),
    h("span", { class: "ix-way-text" },
      h("b", {}, o.label, tagOf(o) ? h("span", { class: `ix-choice-tag${o.tag === "Costly" ? " is-costly" : ""}` }, o.tag) : null),
      o.title ? h("span", { class: "ix-way-line" }, o.disabled ? `Can't run now. ${o.title.replace(/^./, (c) => c.toUpperCase())}` : o.title) : null,
      !o.disabled && (o.note || o.cost) ? h("span", { class: "ix-way-sub" }, [o.note, o.cost].filter(Boolean).join(" · ")) : null),
    !o.disabled && (o.after || o.pace) ? h("span", { class: "ix-way-fig" }, o.after ? h("span", {}, o.after) : null, o.pace ? h("span", {}, o.pace) : null) : null);
  /** Send it as it is, as a way: what it does, and what the chat holds — in the form picked, on a lost session's. */
  const sendRow = () => {
    const a = askNow();
    return h("button", {
      class: `ix-choice ix-way ix-way-send${chosen === SEND ? " is-on" : ""}`,
      type: "button",
      role: "radio",
      "data-choice": SEND,
      "aria-checked": chosen === SEND ? "true" : "false",
      onclick: () => pick(SEND),
    },
      h("span", { class: "ix-way-dot", "aria-hidden": "true" }),
      h("span", { class: "ix-way-text" }, h("b", {}, "Send it as it is", sendsFirst || sendsBest() ? h("span", { class: "ix-choice-tag" }, "Recommended") : null), h("span", { class: "ix-way-line" }, asIsLine(a, opts?.agentName || ""))),
      a.tokens != null ? h("span", { class: "ix-way-fig" }, h("span", {}, `${a.estimated ? "≈" : ""}${tok(a.tokens)}`)) : null);
  };
  /** Ways by name, quoted, as a sentence says them: “A”, “B” and “C”. @param {WayChoice[]} list */
  const namesOf = (list) => {
    const q = list.map((o) => `“${o.label}”`);
    return q.length > 1 ? `${q.slice(0, -1).join(", ")} and ${q[q.length - 1]}` : q[0] || "";
  };
  const paint = () => {
    const ways = opts?.ways || [];
    const send = listed && canSend ? [sendRow()] : [];
    // Send it as it is leads where it comes first (a cold cache, a lost session); after the ways where you held the
    // message, or a way is recommended first.
    const firstWays = ways.filter((o) => first.has(o.id)).map(wayRow);
    drawChoices(waysEl, sendsFirst ? [...send, ...firstWays] : [...firstWays, ...send]);
    const rest = ways.filter((o) => !first.has(o.id));
    drawChoices(restEl, rest.map(wayRow));
    restEl.classList.toggle("hidden", !rest.length);
    more.textContent = rest.length ? `More ways (${rest.length})` : "More";
    more.classList.toggle("hidden", !rest.length && !never);
    // The side model stands whatever way is chosen, naming the ways it serves; one picked can make a summary possible
    // that no model could write.
    const written = ways.filter((o) => o.writes);
    const writes = !!opts?.writable && !!picker && written.length > 0;
    writerFor.textContent = `for ${namesOf(written)}`;
    writerRow.classList.toggle("hidden", !writes);
    onceEl.classList.toggle("hidden", !writes);
    paintForms();
    paintFacts();
    paintAct();
    if (!spent) say();
  };
  /** The card back from an answer that could not go: its ways, its answers, and why. @param {unknown} went */
  const back = (went) => {
    spent = false;
    running = false;
    delete kept.going;
    el.classList.remove("is-running");
    for (const x of answers) x.disabled = false;
    const why = typeof went === "string" ? went : "";
    note.textContent = why;
    note.classList.toggle("hidden", !why);
    paint();
  };
  /** A compaction under way: the card says who makes room, then the compaction's steps, clock and bar with its Stop,
   *  until it comes to something — the message on its way, or the card back with why. @param {AskWork} w */
  const run = (w) => {
    spent = true;
    running = true;
    el.classList.add("is-running");
    for (const x of answers) x.disabled = true;
    note.classList.add("hidden");
    msg.textContent = w.words;
    const row = compactingRow({ bar: true });
    work.replaceChildren(row.el);
    work.classList.remove("hidden");
    /** @type {(() => void) | null} */
    let unwatch = cb.watch?.((p, o) => { if (p) row.set(p, o); }) || null;
    /** @type {any} */
    let timer = null;
    const quit = () => {
      clearInterval(timer);
      unwatch?.();
      unwatch = null;
    };
    // The clock moves between the server's words; a card the page drew away stops watching.
    timer = setInterval(() => (el.isConnected ? row.tick() : quit()), 1000);
    timer?.unref?.();
    void w.done.then((went) => {
      quit();
      work.classList.add("hidden");
      if (went === false || typeof went === "string") return back(went);
      msg.textContent = sends ? "Room made. Your message is on its way." : "Room made.";
    }, () => {
      quit();
      work.classList.add("hidden");
      back(false);
    });
  };
  let asked = 0;
  /** The ways, weighed with the card's choices; a later answer wins over an earlier one still on its way. */
  function load() {
    if (!listed || !cb.options) return;
    const mine = ++asked;
    weighingNow(true);
    cb.options(onceNow()).then((r) => {
      if (mine !== asked) return;
      weighingNow(false);
      if (!r) return;
      opts = r;
      const open = r.ways.filter((o) => !o.disabled);
      // Chosen first: Send it as it is after a break or for a lost session (`sendsFirst`); else the recommended way; else
      // the first that can run, a fold past the instant line never (`over`: the person's to pick); with none, Send it as
      // it is where the card offers it. A pick of the person's stays.
      if (!picked || (chosen !== SEND && !open.some((o) => o.id === chosen)))
        choose(sendsFirst || sendsBest() ? SEND : compactWay() || (canSend ? SEND : null));
      // The card's first ways (§4.12): the main ones that can run and the one chosen; with none that can run, every
      // main one, each with why. Kept as they came.
      for (const o of r.ways) if ((o.main && !o.disabled) || o.recommended || o.id === chosen) first.add(o.id);
      if (!open.length) for (const o of r.ways) if (o.main) first.add(o.id);
      if (picker && once.model == null && r.writer) picker.set(r.writer);
      paint();
    }).catch(() => {
      if (mine === asked) weighingNow(false);
    });
  }
  const el = h("div", { class: "ix-error ix-resume ix-ask", "data-self": "" },
    h("div", { class: "ix-ask-top" },
      h("span", { class: "ix-ask-tile", html: ICONS.foldVertical }),
      h("span", { class: "ix-ask-title" }, askTitle(ask)),
      closeX),
    h("span", { class: "ix-error-words" }, msg, note),
    carries ? carryEl : null,
    listed ? waysEl : null,
    listed ? weighing : null,
    listed ? onceEl : null,
    listed || never ? h("div", { class: "ix-ask-morebar" }, more) : null,
    moreEl,
    work,
    foot);
  paint();
  load();
  if (carries)
    cb.carryOptions?.().then((r) => {
      if (!r) return;
      forms = r.ways;
      if (!carry) carry = (forms.find((o) => o.recommended) || forms[0])?.id || null;
      paint();
    }).catch(() => {});
  if (cb.pending) run(cb.pending);
  // An answer this card's turn gave that is on its way still: held here too, until it comes to something.
  else if (kept.going) {
    spent = true;
    for (const x of answers) x.disabled = true;
    follow(kept.going);
  }
  return el;
}

/** The forms a switch's card lists, fullest first. */
const SWITCH_FORMS = ["plain", "fold+2", "fold", "words"];

/**
 * A form a switch's card offers: its name, what it weighs and what it is, the one chosen first, and — past the new
 * side's line — why room is made first.
 * @typedef {{ id: string, label: string, sub: string, recommended: boolean, disabled: boolean, title: string }} SwitchChoice
 */

/** What a switch's card lists: the forms, and the answer shown first. @typedef {{ ways: SwitchChoice[], suggest?: "send" | "compact" }} SwitchOptions */

/**
 * A form a lost session's card offers its new session: as a switch's, with what the request weighs in it (`tokens`,
 * null where the preview did not weigh it) and whether that fits under the line.
 * @typedef {SwitchChoice & { tokens: number | null, fits: boolean }} CarryChoice
 */

/**
 * What a lost session's card lists (the owner's of 11-06: a moved chat's card weighed its copy as Words, 4.5K, and
 * called it "all of Filament's copy"): each form the new session can carry the turns in, fullest first, with what the
 * request weighs in it — the preview's sweep, the history and what rides beside it (`forms[form].whole`) — and, past the
 * line, that room is made first; the fullest that fits marked as the default, else the form the server carries
 * (`ask.carry`, else Whole) — the one Filament takes where no card asks (lib/card-picks.js `carryPick`).
 * @param {any} pv  the session's compose preview @param {Ask} ask
 * @returns {{ ways: CarryChoice[] }}
 */
export function carryChoices(pv, ask) {
  const sweep = ask.forms ?? pv?.forms ?? {};
  const first = carryPick(sweep, ask);
  // Older servers sent only the total for the selected form. Estimate the difference on those alone.
  const base = !ask.forms && ask.carry ? transferTokens(sweep[ask.carry]) : null;
  const shift = base && Number(ask.tokens) > base ? Number(ask.tokens) - base : 0;
  return {
    ways: SWITCH_FORMS.map((id) => {
      const w = transferTokens(sweep[id]);
      const tokens = w == null ? null : w + shift;
      const fits = transferFits(tokens, ask);
      const named = CARRY_WORDS.find((x) => x.id === id);
      const line = named?.line ? named.line.replace(/^./, (c) => c.toUpperCase()) : "";
      return {
        id,
        label: named?.name || id,
        sub: tokens == null ? "" : fits ? `≈${tok(tokens)}` : `≈${tok(tokens)}, ${ask.usable && tokens >= ask.usable ? "past your line" : "too little room for a reply"}`,
        recommended: id === first,
        disabled: false,
        title: [line, fits ? "" : !ask.usable || Number(tokens) < ask.usable ? "Leave room for a reply" : `past the line at ${fmt.n(Number(ask.usable))}: room is made before your message goes`].filter(Boolean).join(" · "),
        tokens,
        fits,
      };
    }),
  };
}

/**
 * What a switch's card lists (HarnessV4_Tasks A7): each form the new session can carry the turns in, fullest first,
 * with what it weighs there — the preview's sweep (`forms[form].tokens`) and the agent's own prompt and tools
 * (`own`) — and, past the new side's line, that room is made before it goes. A form the preview did not weigh is
 * listed without a figure, and so is every form where the new side goes on in its own session (`resumes`): it is handed
 * the turns it missed, which the preview's figures, of the whole copy, do not weigh. Where the model that answered last
 * can write a summary first (`handoff`; the owner's of 11-08), it is listed after the forms, and the side model's
 * (`side`; the owner's of 11-27) after it. Into a model Filament calls (`loop`) there is no form to choose: Send as it
 * is, the copy as composed with what it weighs, the handoffs and the instant fold (`fold`, the owner's of 12-07), with
 * no model call. Chosen first: the way Filament takes where no card asks (lib/card-picks.js `switchPick`), the cheapest
 * first — as it is where the turns weigh within the instant line whole; else a summary from the warm cache of the side
 * that answered last, the instant fold within its line, the side model's summary, the chat's own form
 * (`context.carry`) stepping down to the fullest that fits.
 * @param {any} pv  the session's compose preview @param {SwitchAsk} q
 * @returns {SwitchOptions}
 */
export function switchChoices(pv, q) {
  /** @param {number | null} tokens */
  const transferSize = (tokens) => {
    if (!tokens) return "";
    const size = "≈" + fmt.n(tokens) + " tokens";
    if (transferFits(tokens, q)) return size;
    return q.usable && tokens >= q.usable ? size + ", past the line at " + fmt.n(q.usable) + ": room is made first" : size + ", too little room for a reply";
  };
  if (q.loop) {
    const held = Number(q.held) || 0;
    const fits = transferFits(held, q);
    const size = transferSize(held);
    const first = switchPick(q);
    return {
      ways: [
        {
          id: "send",
          label: "Send as it is",
          sub: [size, q.sealed ? `only the turns since; ${q.sealed}` : q.pointer ? "every turn since the agent compacted its own context, as it stands" : q.compacted ? "the summary, then every turn since, as it stands" : "every turn as it stands"].filter(Boolean).join(" · "),
          recommended: first === "send",
          disabled: false,
          title: fits ? "" : "The copy does not fit under the line, so room is made before the message goes",
        },
        ...(q.handoff ? [handoffChoice(q, first === "handoff")] : []),
        ...(q.side ? [sideChoice(q, first === "side")] : []),
        ...(q.fold ? [foldChoice(q, first === "fold")] : []),
      ],
      suggest: "send",
    };
  }
  const sweep = q.resumes ? {} : pv?.forms || {};
  const rows = SWITCH_FORMS.map((id) => {
    const weighs = transferTokens(sweep[id], q.own);
    return { id, weighs, fits: transferFits(weighs, q) };
  });
  const first = switchPick(q, { forms: sweep });
  return {
    ways: [...rows.map((r) => {
      const named = CARRY_WORDS.find((x) => x.id === r.id);
      const size = transferSize(r.weighs);
      return {
        id: r.id,
        label: named?.name || r.id,
        sub: [size, named?.line || ""].filter(Boolean).join(" · "),
        recommended: r.id === first,
        disabled: false,
        title: r.fits ? "" : "The new session cannot take this form under its line, so the session makes room before the message goes",
      };
    }), ...(q.handoff ? [handoffChoice(q, first === "handoff")] : []), ...(q.side ? [sideChoice(q, first === "side")] : [])],
    suggest: "compact",
  };
}

/**
 * The side a switch's question moves to, as its cards name it: a coding agent by its login's title, as the question
 * names it; a model Filament calls (`loop`) as the pickers name it, where the question names its id.
 * @param {SwitchAsk} q
 */
const toNamed = (q) => (q.loop ? prettyModel(q.to.name) : q.to.name);

/**
 * Who writes a summary before a switch, as its cards name it: a coding agent in its own session (`self`) by its login's
 * title, a model as the pickers name it, where the question names its id.
 * @param {Handoff} hand
 */
const writerNamed = (hand) => (hand.way === "self" ? hand.by : prettyModel(hand.by));

/**
 * The side model's summary as a switch's card lists it (the owner's of 11-27): `context.compaction.model`, else memory's
 * model, writes Filament's summary of its copy first, and the side switched to starts from it.
 * @param {SwitchAsk} q @param {boolean} first
 * @returns {SwitchChoice}
 */
function sideChoice(q, first) {
  const s = /** @type {Handoff} */ (q.side);
  return {
    id: "side",
    label: `Summary by ${writerNamed(s)} first`,
    sub: `the side model reads Filament's copy · ${toNamed(q)} starts from the summary`,
    recommended: first,
    disabled: false,
    title: `${writerNamed(s)}, the side model, writes Filament's summary of its copy; then the message goes`,
  };
}

/**
 * The instant fold as a switch into Filament's loop lists it (the owner's of 12-07: on the switch's card "the instant
 * fold should be available same as" on the compaction card): Filament folds its copy first, every tool call to one
 * line, with no model call, and the model switched to starts from it.
 * @param {SwitchAsk} q @param {boolean} first
 * @returns {SwitchChoice}
 */
function foldChoice(q, first) {
  const f = /** @type {{ after: number, turns: number }} */ (q.fold);
  return {
    id: "fold",
    label: "Instant fold first",
    sub: `≈${fmt.n(f.after)} tokens after · your words and the answers stay, each tool call one line · no model call`,
    recommended: first,
    disabled: false,
    title: `Filament folds its copy, ${f.turns === 1 ? "1 turn" : `${f.turns} turns`} to your words, one line per tool call and the reply; then the message goes`,
  };
}

/** Why a switch card's side model picker is held: the answer it named is on its way. */
const ON_ITS_WAY = "Your answer is on its way: the side model it names goes with it";

/**
 * A switch's ways with the side model picked on its card for this once (the owner's of 12-07: the card's side model
 * picker, as the compaction card has it): the side summary's row names that model.
 * @param {SwitchChoice[]} ways @param {SwitchAsk} q @param {string | null | undefined} pick
 * @returns {SwitchChoice[]}
 */
export function withSidePick(ways, q, pick) {
  if (!pick) return ways;
  const by = prettyModel(pick);
  return ways.map((o) => (o.id === "side"
    ? { ...o, label: `Summary by ${by} first`, sub: `the side model picked here reads Filament's copy · ${toNamed(q)} starts from the summary`, title: `${by}, the side model picked here, writes Filament's summary of its copy; then the message goes` }
    : o));
}

/**
 * The side model row of a switch's card, for this switch only: the picker, and the way it writes for. Shown while the
 * side model's summary is listed; a pick names that row's writer (`withSidePick`), and nothing is saved to the chat.
 * @param {WriterPicker | null} picker
 */
function sidePickRow(picker) {
  const forWay = h("span", { class: "ix-ask-hint" });
  const el = h("div", { class: "ix-ask-once hidden", title: "For this switch only: nothing is saved to the chat's settings" },
    h("div", { class: "ix-ask-head" }, h("span", { class: "ix-ask-lead" }, "For this switch only"), h("span", { class: "ix-ask-hint" }, "nothing is saved to the chat's settings")),
    h("label", { class: "ix-ask-field" }, "Side model", picker ? picker.el : null, forWay));
  /** Shown where the side's row is listed, naming it. @param {SwitchChoice | undefined} side */
  const show = (side) => {
    el.classList.toggle("hidden", !picker || !side);
    forWay.textContent = side ? `for “${side.label}”` : "";
  };
  return { el, show };
}

/**
 * The handoff as a switch's card lists it (the owner's of 11-08): the model that answered last writes a summary of the
 * chat first — from its cache while it is warm —, and the side switched to starts from it. One whose session holds what
 * the copy's pointer left out (`holds`) writes those turns into it too.
 * @param {SwitchAsk} q @param {boolean} first
 * @returns {SwitchChoice}
 */
function handoffChoice(q, first) {
  const h = /** @type {Handoff} */ (q.handoff);
  const c = h.cache;
  const cache = h.holds ? "the turns only its session holds among them" : c?.state === "warm" ? `from its warm cache, ${spanWords(c.leftMs)} left` : c?.state === "cold" ? "its cache is cold: it reads the chat again" : "";
  return {
    id: "handoff",
    label: `Summary by ${writerNamed(h)} first`,
    sub: [cache, `${toNamed(q)} starts from the summary`].filter(Boolean).join(" · "),
    recommended: first,
    disabled: false,
    title: h.way === "self" ? `${h.by} writes Filament's summary in its own session; then the message goes` : `${writerNamed(h)} writes Filament's summary; then the message goes`,
  };
}

/**
 * The card a switch asks with before its first message (HarnessV4_Tasks A7), in place of the error banner on the turn
 * the server stopped: the server's words — the switch, and what happens now —, the new side's window and line, then each
 * form the new session can carry the turns in, with what it weighs there (`options`, `switchChoices`), the first choice
 * marked; where the new side goes on in its own session, the turns it missed go in the form chosen. Asked every time:
 * what the session will hold is the person's to see before it goes. The answers: Switch and send, with the form
 * chosen, and Dismiss — the message goes back to the box, with its files (the page's `onTakeBack`). Switch and send is
 * held until the forms are weighed, reading "Weighing…" meanwhile: the server suggests Whole on an account switch
 * without weighing it, and only the weighing says whether it fits the new window (the hunt of 11-09) — where the
 * weighing fails, the server's stands. Where the side model's summary is listed, the side model that writes it for this
 * switch only (`writerPicker`, the owner's of 12-07), sent with the answer: nothing is written to the chat.
 * @param {string} message @param {Ask} ask
 * @param {{ options?: () => Promise<SwitchOptions | null>, onSwitch?: (form: string, o: { sideModel: string | null }) => unknown, onDismiss?: () => void,
 *   writerPicker?: (onPick: (name: string) => void) => WriterPicker | null, kept?: SwitchKept }} [cb]
 *   an answer that is false, or resolves false or to the words of why it could not go, gives the card back; `kept`, the
 *   form picked, the side model picked, the forms' weighing and an answer on its way, kept on the turn (`CardKept`): a
 *   card drawn again weighs nothing again, nor sends twice
 */
export function switchCard(message, ask, cb = {}) {
  const kept = cb.kept || {};
  const q = /** @type {SwitchAsk} */ (ask.switch);
  /** The side model picked here, for this switch only. */
  const picker = cb.writerPicker
    ? cb.writerPicker((name) => {
        if (!name || name === kept.model || spent) return;
        kept.model = name;
        paint();
      })
    : null;
  // The chip names who writes from the start: the model picked, else the chat's side model (the review of 12-07: it
  // read "Choose a model" while a side model stood).
  if (picker) picker.set(kept.model || q?.side?.by || "");
  const sideRow = sidePickRow(picker);
  /** Until the forms are weighed, the one the server suggests. @type {string | null} */
  let chosen = (kept.picked && kept.chosen) || ask.switch?.suggested || null;
  let spent = false;
  /** Whether the forms are weighed, or none will be. */
  let weighed = !cb.options;
  /** @type {SwitchChoice[]} */
  let ways = [];
  /** Why the last answer could not go, on the card it gave back. */
  const note = h("span", { class: "ix-ask-note hidden" });
  /** What the answer came to: one that could not go — a turn still running in the chat, a send refused before it went —
   *  gives the card back, saying why where the page did. @param {unknown} went */
  const answered = (went) => {
    if (went !== false && typeof went !== "string") return;
    spent = false;
    delete kept.going;
    picker?.lock?.(null);
    go.disabled = !weighed || !cb.onSwitch;
    if (dismiss) dismiss.disabled = false;
    note.textContent = typeof went === "string" ? went : "";
    note.classList.toggle("hidden", !note.textContent);
  };
  /** What the answer on its way came to, once it comes. @param {unknown} went */
  const follow = (went) => {
    if (went instanceof Promise) void went.then(answered, () => answered(false));
    else answered(went);
  };
  const goTitle = ask.switch?.loop ? "Send the message the way chosen" : "Start the new session with the turns in the form chosen, and send the message";
  /** @type {HTMLButtonElement} */
  const go = h("button", { class: "primary sm", type: "button", title: weighed ? goTitle : "Waits while each form is weighed for the new session", onclick: () => {
    if (spent || go.disabled || !weighed || !chosen) return;
    spent = true;
    go.disabled = true;
    if (dismiss) dismiss.disabled = true;
    picker?.lock?.(ON_ITS_WAY);
    note.classList.add("hidden");
    const went = cb.onSwitch?.(chosen, { sideModel: chosen === "side" ? kept.model ?? null : null });
    kept.going = went instanceof Promise ? went : true;
    follow(went);
  } }, weighed ? "Switch and send" : "Weighing…");
  if (!cb.onSwitch || !weighed) go.disabled = true;
  // Held while the answer is under way, as the ask card's Not now is: the message has gone, or waits on a handoff's
  // summary that sends it once written — given back to the box then, it would go twice (the hunt of 11-08).
  /** @type {HTMLButtonElement | null} */
  const dismiss = cb.onDismiss ? h("button", { class: "ghost sm", type: "button", title: "Close the card: your message goes back to the box", onclick: () => { if (!spent) cb.onDismiss?.(); } }, "Dismiss") : null;
  const waysEl = choiceGroup({ class: "ix-choices ix-ask-ways", "aria-label": "What the new session carries" });
  const paint = () => {
    const shown = q ? withSidePick(ways, q, kept.model) : ways;
    sideRow.show(shown.find((o) => o.id === "side"));
    drawChoices(waysEl, shown.map((o) => h("button", {
      class: `ix-choice${o.id === chosen ? " is-on" : ""}`,
      type: "button",
      role: "radio",
      "data-choice": o.id,
      "aria-checked": o.id === chosen ? "true" : "false",
      title: o.title,
      onclick: () => {
        if (spent) return;
        chosen = kept.chosen = o.id;
        kept.picked = true;
        paint();
      },
    }, h("b", {}, o.label), h("span", {}, o.sub), o.recommended ? h("span", { class: "ix-choice-tag" }, "Recommended") : null)));
  };
  /** The forms weighed, or not to be: Switch and send can go. Held, its face said why: the weighing can take a minute on
   *  a long chat, and a button disabled with no word reads as broken (the owner's of 11-09). */
  const ready = () => {
    weighed = true;
    go.textContent = "Switch and send";
    go.title = goTitle;
    if (cb.onSwitch) go.disabled = false;
  };
  // Weighed once for the turn: a card drawn again, the weighing done or under way, waits on that one.
  if (cb.options) kept.weighing ??= cb.options().catch(() => null);
  kept.weighing?.then((r) => {
    if (!r) return;
    ways = r.ways;
    chosen = (kept.picked && ways.some((o) => o.id === kept.chosen) ? kept.chosen : null) || (ways.find((o) => o.recommended) || ways[0])?.id || chosen;
    paint();
  }).finally(() => {
    ready();
    if (spent) go.disabled = true;
  });
  // Switch and send this card's turn gave, on its way still: held here too, until it comes to something.
  if (kept.going) {
    spent = true;
    go.disabled = true;
    if (dismiss) dismiss.disabled = true;
    picker?.lock?.(ON_ITS_WAY);
    follow(kept.going);
  }
  const facts = askFacts(ask);
  return h("div", { class: "ix-error ix-resume ix-ask ix-switch", "data-self": "" },
    h("span", { class: "ix-error-main" }, h("span", { class: "ix-error-ic", html: ICONS.repeat }), h("span", { class: "ix-error-msg" }, message)),
    note,
    facts.length ? h("div", { class: "ix-ask-facts" }, ...facts.map((f) => h("span", { class: "ix-ask-fact" }, f))) : null,
    cb.options ? h("span", { class: "ix-ask-lead" }, ask.switch?.loop ? `How ${toNamed(ask.switch)} starts` : ask.switch?.resumes ? "The turns it missed go as" : "The new session carries the turns as") : null,
    cb.options ? waysEl : null,
    cb.options ? sideRow.el : null,
    h("span", { class: "ix-error-acts" }, go, dismiss));
}

/**
 * One side of a running turn's switch as the server says it (core/switch-kind.js `RunsOn`): the upstream its route
 * lands on, whether that is a coding agent's, the model, and the level, speed, tier and window it runs at.
 * @typedef {{ upstream: string | null, agent: boolean, agentKey?: string | null, base: string, effort: string | null,
 *   fast: boolean, flex: boolean, codexSpeed?: string, window?: number | null }} RunsOnView
 */

/**
 * A change of the chat's model or effort made while its turn runs (the owner's of 12-05: "i should be able to switch
 * models and efforts in a running turn"), as the server says it (GET /sessions/:id/switch, the events feed's `switch`;
 * sessions/service.js `switchView`): `kind` what it is to the turn — `effort`, the same model at another level, speed or
 * tier; `model`, another model on the same engine; `engine`, another engine, provider or account, where the turn ends at
 * its next step and the next starts there —, `changed` its parts, `cache` what it does to the cache, `name` the name the
 * turn sends on it, `to` what it runs on, `problem` why no turn could run on it now, `follows` the person's answer (true:
 * at the turn's next step; false: at its next turn; null: none yet, which is the next turn), `carry` what a move
 * carries, `cannot` why the turn said it could not follow it, `stays` why the turn's engine follows no such change
 * inside a turn, as it said at the turn's start (its next turn runs on it); `asks`, whether a card asks the person
 * (Settings › Experimental › Ask before a handoff, the owner's of 12-07): where none does, Filament answered it as the
 * card recommends, and a line says what the turn does; `waited`, a step it was answered that a write without --now made
 * wait for the next turn (the lead's X2), said, with the step offered again.
 * @typedef {{ id: number, kind: "effort" | "model" | "engine", changed: string[], cache: "keeps" | "rewrites" | "cold",
 *   account: boolean, name: string, to: RunsOnView, problem: string | null, follows: boolean | null, carry: string | null, sideModel?: string | null,
 *   cannot: string | null, stays?: string | null, asks?: boolean, waited?: boolean }} PendingSwitchView
 */

/**
 * A chat's switch as the page keeps it: the server's view — what the running turn runs on (`on`, with the name it
 * sends), the parts of a change of its own model or effort its engine follows inside the turn (`takes`, null where it
 * follows every change) and the change it may follow (`pending`) — and a move to another engine the turn ends for
 * (`move`): `moving` from the step its engine said so, `owed` once the turn ended, `free` once it gave the chat back,
 * `taken` while the turn Filament starts there runs, and `ending` while the page reads how that turn ended; `ended` once
 * the turn's end said it owes the move. What the person sends meanwhile waits for that turn (app.js `movingBetween`).
 * @typedef {{ on: (RunsOnView & { name: string }) | null, takes?: string[] | null, pending: PendingSwitchView | null,
 *   switchFrom?: number | null, move: { name: string, carry: string | null, sideModel?: string | null, loop?: boolean, phase: "moving" | "owed" | "free" | "taken" | "ending", ended?: boolean } | null }} SwitchState
 */

/**
 * What a change made while the turn runs weighs (GET /sessions/:id/switch/weights; switch-question.js `SwitchWeights`):
 * `held` what the turn holds on the side it runs on now; `window` and `usable` the side switched to's window and line;
 * `fits`, on the same engine, `held` under that line; `writer` who writes the summary at that line first on Filament's
 * loop; for a move to another engine, `question` what its next turn's start asks (`SwitchAsk`) and `forms` each form a
 * fresh agent session carries, the running turn in it. `running` false: the turn has handed nothing over yet.
 * @typedef {{ id: string, kind: string, cache: string, running: boolean, held: number | null, window: number | null,
 *   usable: number | null, fits: boolean | null, writer: Handoff | null, question: SwitchAsk | null,
 *   forms: Record<string, { tokens: number, fixed: number, whole: number }> | null }} SwitchWeightsView
 */

/**
 * What the running turn does now, for when its next step comes (live-line.js `liveLineOf`): it waits for the person's
 * answer, a call of its runs, or it thinks.
 * @typedef {"asks" | "acting" | "thinking"} SwitchWaits
 */

/** A level as the card says it: the model's own where the name asks for none. @param {string | null | undefined} e */
const levelSaid = (e) => (e ? /** @type {Record<string, { words: string }>} */ (LEVELS)[e]?.words || e : "the model's default");

/**
 * What the person changed while the turn runs, in the card's words (core/switch-kind.js `switchWords`, each side named
 * as a person reads it): "the effort from High to Low", "the model from Claude Opus 5.5 to GLM-5.3", "the account from
 * a to b", "fast mode on", two or more joined.
 * @param {SwitchState["on"]} on @param {PendingSwitchView} p
 */
export function switchedWhat(on, p) {
  const ch = p.changed || [];
  /** @param {unknown} w */
  const windowSaid = (w) => (Number(w) > 0 ? `${fmt.n(Number(w))} tokens` : "the model's standard");
  /** @type {string[]} */
  const parts = [];
  if (ch.includes("model") || ch.includes("agent")) parts.push(`the model from ${prettyModel(on?.name)} to ${prettyModel(p.name)}`);
  else if (ch.includes("upstream")) parts.push(`${p.account ? "the account" : "the provider"} from ${on?.upstream || "none"} to ${p.to?.upstream || "none"}`);
  if (ch.includes("window")) parts.push(`the context window from ${windowSaid(on?.window)} to ${windowSaid(p.to?.window)}`);
  if (ch.includes("effort")) parts.push(`the effort from ${levelSaid(on?.effort)} to ${levelSaid(p.to?.effort)}`);
  if (ch.includes("codexSpeed")) parts.push(`Codex speed from ${codexSpeedName(on?.codexSpeed)} to ${codexSpeedName(p.to?.codexSpeed)}`);
  if (ch.includes("fast")) parts.push(`fast mode ${p.to?.fast ? "on" : "off"}`);
  if (ch.includes("flex")) parts.push(`the flex tier ${p.to?.flex ? "on" : "off"}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] || "the chat's model";
}

/**
 * Each side of the switch as the card names it: a coding agent by its login's title, as a move's question names it where
 * it came; a model as the pickers name it, the model card's way, another account's with its login.
 * @param {SwitchState} sw @param {SwitchWeightsView | null} w
 */
export function switchSides(sw, w) {
  const q = w?.question;
  const p = sw.pending;
  const name = p?.name || sw.move?.name || "";
  return {
    from: sw.on?.agent && q?.from?.name ? q.from.name : prettyModel(sw.on?.name),
    to: q?.to?.name && !q.loop ? q.to.name : p?.account && p.to?.upstream ? `${prettyModel(name)} on ${p.to.upstream}` : prettyModel(name),
  };
}

/**
 * What the model and effort pickers say while a turn runs in the chat (the owner's of 12-05: "i should be able to
 * switch models and efforts in a running turn"): the chip names the chat's setting, which a pick moves at once; this
 * line, what the turn runs on and when a change picked reaches it. With no change made yet, how one would: where its
 * engine follows one inside the turn (Filament's loop; a coding agent whose switch says it takes a part, `takes`) the
 * card over the box asks whether at the turn's next step or from its next turn; a coding agent whose switch says it
 * takes none, at its next turn, and a move to another engine at its step where the card says so.
 * With one made, where it stands: at the next step once the person chose it, else from the next turn (the turn goes on
 * as it runs, and the card still offers the step where it could take it). Null with no turn running, or nothing said
 * yet of what it runs on.
 * @param {{ runs: string | null, agent: boolean, sw: SwitchState | null }} o  `runs` the model the turn runs on, as
 *   Filament names it (app.js `runningModelOf`); `agent` the turn is a coding agent's; `sw` the chat's switch as the
 *   page keeps it
 * @returns {string | null}
 */
export function switchRunsLine({ runs, agent, sw }) {
  const on = prettyModel(runs || sw?.on?.name || "");
  if (!on) return null;
  const p = sw?.pending;
  if (!p)
    return agent && Array.isArray(sw?.takes) && !sw.takes.length
      ? `This turn runs on ${on}. A change of its model or effort reaches its next turn; a move to another engine can end it at its next step.`
      : `This turn runs on ${on}. A change you pick here can reach it at its next step or wait for its next turn: the card over the box asks.`;
  const what = switchedWhat(sw?.on || null, p);
  const blocked = !!(p.stays || p.cannot || p.problem);
  if (p.follows === true && !blocked) return p.kind === "engine" ? `You changed ${what}: this turn ends at its next step, and the next starts there.` : `You changed ${what}: this turn takes it at its next step.`;
  const later = `You changed ${what}: this turn goes on on ${on} to its end, and the next runs on it.`;
  return p.follows == null && !blocked ? `${later} Choose its next step on the card over the box to ${p.kind === "engine" ? "move" : "switch"} sooner.` : later;
}

/**
 * The two answers to a change made while the turn runs: at its next step, recommended where a turn could run on the
 * change now and refused where none could; or from its next turn. Each says what it does; the step what it costs where
 * the weighing came: an effort's cache kept or written once more, another model reading the turn with nothing of it
 * cached and, past that model's line, who makes room first; another engine, the turn ending there for the next to start.
 * @param {SwitchState} sw @param {SwitchWeightsView | null} w
 * @returns {{ id: "step" | "next", label: string, line: string, recommended: boolean, disabled: boolean }[]}
 */
export function whenChoices(sw, w) {
  const p = /** @type {PendingSwitchView} */ (sw.pending);
  const { from, to } = switchSides(sw, w);
  const held = w?.running && Number(w.held) > 0 ? `≈${tok(Number(w.held))}` : "";
  const past = w?.fits === false && Number(w.usable) > 0 ? `It is past ${to}'s line at ${tok(Number(w.usable))}: ${w.writer ? `${writerNamed(w.writer)} writes a summary first.` : "room is made first."}` : "";
  const step = p.problem
    ? `No turn could run on ${to} now: ${p.problem}.`
    : p.kind === "effort"
      ? `The turn goes on with it from its next step, ${p.cache === "keeps" ? "its cache kept" : `its cache written once more${held ? ` (${held})` : ""}`}.`
      : p.kind === "model"
        ? [`${to} takes the turn from its next step${sw.on?.agent ? ", in the same session" : ""}, reading it${held ? ` (${held})` : ""}: nothing of it is cached there yet.`, past].filter(Boolean).join(" ")
        : `The turn ends at its next step, and ${to} starts the next turn from there, carrying the chat as chosen below.`;
  const next = p.kind === "engine" ? `This turn finishes on ${from}, and your next message asks how ${to} starts.` : "This turn finishes as it runs now, and your next message runs on the change.";
  return [
    { id: "step", label: "At its next step", line: step, recommended: !p.problem, disabled: !!p.problem },
    { id: "next", label: "From its next turn", line: next, recommended: false, disabled: false },
  ];
}

/**
 * What a move to another engine can carry, as the switch's card between turns lists it (A7, `switchChoices`), weighed
 * with the running turn in it: into a coding agent each form its fresh session carries the chat in and a summary written
 * first, into Filament's loop the copy as it stands or a summary first. Null until the weighing came, or where it says
 * no question.
 * @param {SwitchWeightsView | null} w
 * @returns {SwitchOptions | null}
 */
export function moveChoices(w) {
  return w?.question ? switchChoices({ forms: w.forms || {} }, w.question) : null;
}

/**
 * When the turn's next step comes, from what it does now: once the person answered what it asks, once the call running
 * now ended, or once its next call ends; and what a turn that ends before it leaves the change to.
 * @param {SwitchWaits | null} now @param {PendingSwitchView["kind"]} kind @param {string} to
 */
export function switchWaitsWords(now, kind, to) {
  const when = now === "asks" ? "once you answer what it asks" : now === "acting" ? "once the call running now ends" : "once its next call ends";
  return `Its next step comes ${when}. If the turn finishes first, a message held for the switch starts the next turn. Without one, ${kind === "engine" ? `your next message asks how ${to} starts` : "your next message runs on the change"}.`;
}

/**
 * A carry as the card names it once chosen: a form by its name, a summary by who writes it (the side model picked on
 * the card, `sideModel`, where one was), the copy as it stands, or into Filament's loop (`loop`) the copy folded first.
 * @param {string | null} carry @param {SwitchWeightsView | null} w @param {{ sideModel?: string | null, loop?: boolean }} [o]
 */
const carrySaid = (carry, w, { sideModel = null, loop = false } = {}) => {
  if (!carry) return "";
  if (carry === "send") return "the chat as it stands";
  if (carry === "fold" && loop) return "the chat folded first, with no model call";
  if (carry === "handoff") return w?.question?.handoff ? `a summary by ${writerNamed(w.question.handoff)}` : "a summary by the model that answered last";
  if (carry === "side") return sideModel ? `a summary by ${prettyModel(sideModel)}` : w?.question?.side ? `a summary by ${writerNamed(w.question.side)}` : "a summary by the side model";
  return CARRY_WORDS.find((x) => x.id === carry)?.name || carry;
};

/**
 * What the card keeps between its draws for the change it asks about: the answer picked, the carry and the side model
 * picked for a summary by the side model, whether the
 * person picked them, an answer on its way, and whether a turn's answered card was opened to change the answer.
 * @typedef {{ when?: "step" | "next", carry?: string | null, model?: string | null, picked?: boolean, carryPicked?: boolean, going?: Promise<unknown>, open?: boolean }} SwitchNowKept
 */

/**
 * A change of the model or effort made while the turn runs that no card asks about (`asks` false, the owner's of 12-07:
 * "it should be automatic and seamless"): one quiet line over the message box, with no answer to give — what the turn
 * does with it, as Filament answered it: at its next step, a move there carrying what is picked as its next turn starts;
 * or at its next turn, with why.
 * @param {SwitchState} sw @param {PendingSwitchView} p
 * @returns {HTMLElement}
 */
export function switchNowLine(sw, p) {
  const { to } = switchSides(sw, null);
  const what = switchedWhat(sw.on, p);
  const why = p.problem ? `this turn cannot run on ${to} (${p.problem.replace(/\.$/, "")})` : p.cannot ? `this turn could not switch (${p.cannot.replace(/\.$/, "")})` : p.stays ? p.stays.replace(/\.$/, "")
    : p.waited ? `the ${p.kind === "engine" ? "move" : "switch"} at its next step answered before waits for that turn too` : "";
  const words = p.follows === true
    ? p.kind === "engine" ? `Moving to ${to} at its next step` : `Switching ${what} at its next step`
    : `${what.replace(/^./, (c) => c.toUpperCase())} at the next turn${why ? `: ${why}` : ""}`;
  return h("div", { class: "ix-switch-line", role: "status", "aria-label": "Switch while the turn runs" },
    h("span", { class: "ix-switch-line-tile", "aria-hidden": "true", html: ICONS.arrowRightLeft }),
    h("span", {}, words));
}

/**
 * The card over a chat's running turn for a change of its model or effort made while it runs (the owner's of 12-05: "i
 * should be able to switch models and efforts in a running turn"), in every tab of the chat, drawn from the server's
 * switch. Asked: what changed, and the two answers as rows — At its next step (recommended) or From its next turn —
 * with what each does and, on the step, what it costs (`whenChoices`); for a move to another engine the forms the next
 * turn carries the chat in, weighed with the running turn in them (`moveChoices`), its act held until they are; when the
 * next step comes (`switchWaitsWords`, read each second from the turn as it goes); and at its foot the one act. An
 * unanswered change waits for the next turn, as From its next turn does. Answered, it says what will happen, with the
 * way to change the answer; a turn that could not follow it says why, with Try again; one whose engine follows no such
 * change inside a turn (`stays`) says so, asking nothing; a move under way says where the chat goes, and that what is
 * sent meanwhile waits for its turn. None while nothing waits. Where a move lists the side model's summary, the side
 * model that writes it for this once (`writerPicker`, the owner's of 12-07) goes with the answer.
 * @param {SwitchState} sw
 * @param {{ weights?: () => Promise<SwitchWeightsView | null>, waits?: () => SwitchWaits | null,
 *   onAnswer?: (when: "step" | "next", carry: string | null, sideModel: string | null) => unknown,
 *   writerPicker?: (onPick: (name: string) => void) => WriterPicker | null, kept?: SwitchNowKept }} [cb]
 *   `onAnswer`: an answer that is false, or resolves false or to the words of why it could not go, gives the card back
 *   with them; `kept`: what the card keeps for the change between its draws
 * @returns {HTMLElement | null}
 */
export function switchNowCard(sw, cb = {}) {
  const kept = cb.kept || {};
  const p = sw.pending;
  const move = sw.move && sw.move.phase !== "taken" && sw.move.phase !== "ending" ? sw.move : null;
  if (!move && !p && sw.switchFrom && (sw.on || sw.move?.phase === "taken")) {
    const to = prettyModel(sw.on?.name || sw.move?.name);
    return h("div", { class: "ix-switch-line", role: "status" },
      h("span", { class: "ix-switch-line-tile", "aria-hidden": "true", html: ICONS.arrowRightLeft }),
      h("span", {}, `${to} is continuing your message from turn ${sw.switchFrom} after the model switch.`));
  }
  if (!move && !p) return null;
  if (!move && p && p.asks === false) return switchNowLine(sw, p);
  /** @type {SwitchWeightsView | null} */
  let w = null;
  const title = h("span", { class: "ix-ask-title" });
  const msg = h("span", { class: "ix-error-msg" });
  const note = h("span", { class: "ix-ask-note hidden" });
  const waitsEl = h("span", { class: "ix-switch-waits hidden" });
  const waysEl = choiceGroup({ class: "ix-ask-ways", "aria-label": "When the turn switches" });
  const formsEl = choiceGroup({ class: "ix-choices", "aria-label": "What the next turn carries" });
  const formsLead = h("span", { class: "ix-ask-lead" });
  const weighing = h("span", { class: "ix-ask-hint" }, "Weighing what each way carries…");
  const picker = cb.writerPicker
    ? cb.writerPicker((name) => {
        if (!name || name === kept.model || spent) return;
        kept.model = name;
        paint();
      })
    : null;
  const sideRow = sidePickRow(picker);
  const carryEl = h("div", { class: "ix-ask-carry hidden" }, formsLead, formsEl, weighing, sideRow.el);
  const facts = h("div", { class: "ix-ask-facts" });
  /** @type {HTMLButtonElement[]} */
  const answers = [];
  let spent = false;
  /** @param {string} cls @param {string} label @param {string} tip @param {() => void} onclick */
  const button = (cls, label, tip, onclick) => {
    const b = /** @type {HTMLButtonElement} */ (h("button", { class: cls, type: "button", title: tip, onclick: () => { if (!b.disabled && !spent) onclick(); } }, label));
    answers.push(b);
    return b;
  };
  /** The card back from an answer, saying why where it could not go. @param {unknown} went */
  const back = (went) => {
    spent = false;
    for (const b of answers) b.disabled = false;
    picker?.lock?.(null);
    note.textContent = typeof went === "string" ? went : "";
    note.classList.toggle("hidden", !note.textContent);
    paint();
  };
  /**
   * What an answer on its way came to, which is then on its way no more: one that could not go gives the card back with
   * why; one that went is drawn by the switch the server said, and a card drawn while it was on its way (`held`) is
   * given back with that switch's face.
   * @param {Promise<unknown>} done @param {boolean} held
   */
  const follow = (done, held) =>
    void done.then((went) => went, () => false).then((went) => {
      if (kept.going === done) delete kept.going;
      if (went === false || typeof went === "string") back(went);
      else if (held) back(null);
    });
  /**
   * An answer: each answer waits while it is on its way. `sideModel`: who writes a side summary, the model picked here
   * unless the answer names its own (Try again sends the one that stands).
   * @param {"step" | "next"} when @param {string | null} carry @param {string | null} [sideModel]
   */
  const answer = (when, carry, sideModel = carry === "side" ? kept.model ?? null : null) => {
    if (spent || !cb.onAnswer) return;
    spent = true;
    for (const b of answers) b.disabled = true;
    picker?.lock?.(ON_ITS_WAY);
    note.classList.add("hidden");
    kept.open = false;
    kept.going = Promise.resolve(cb.onAnswer(when, carry, carry === "side" ? sideModel : null));
    follow(kept.going, false);
  };
  /** The asked face: whether the card asks now — an unanswered change, or an answered one opened to change. */
  const asking = () => !!p && !move && (p.follows == null || !!kept.open) && !p.cannot && !p.stays;
  /** The answer chosen on the asked face: the person's pick, else the step where a turn could run on it. */
  const whenNow = () => (kept.picked && kept.when ? kept.when : p?.problem ? "next" : "step");
  const engine = p?.kind === "engine";
  /** The carry chosen: the person's pick, else the recommended one, once the weighing came. */
  const carryNow = () => {
    const ways = moveChoices(w)?.ways || [];
    if (kept.carryPicked && ways.some((o) => o.id === kept.carry)) return kept.carry ?? null;
    return (ways.find((o) => o.recommended) || ways[0])?.id || null;
  };
  // The one act, by the answer chosen; held on a move until the forms are weighed, or none will be.
  let weighed = !engine || !cb.weights;
  const act = button("primary sm ix-ask-act", "", "", () => {
    if (!weighed && whenNow() === "step" && engine) return;
    answer(whenNow(), whenNow() === "step" && engine ? carryNow() : null);
  });
  /** The way to change an answer given, or to try one the turn could not follow again. */
  // The face that asks again opens on the answer that stands: its carry and the side model it named (the review of 12-07:
  // answered from a shell or another page, Change and Try again sent the chat's side model in place of the one named).
  const change = button("ghost sm", "Change", "Answer again", () => {
    if (!kept.carryPicked && p?.carry) Object.assign(kept, { carry: p.carry, carryPicked: true });
    if (!kept.model && p?.sideModel) kept.model = p.sideModel;
    kept.open = true;
    paint();
  });
  const again = button("ghost sm", "Try at its next step again", "The turn weighs it again at its next step: what kept it may be gone", () => answer("step", p?.carry ?? null, p?.sideModel ?? null));
  const instead = button("ghost sm", "Wait for its next turn", "This turn finishes as it runs now; its next turn runs on the change", () => answer("next", null));
  // A step answered before that a write without --now made wait for the next turn (`waited`, the lead's X2): taken back
  // in one press.
  const stepAgain = button("ghost sm", engine ? "Move at its next step" : "Switch at its next step", "As answered before: the turn follows the change at its next step", () => answer("step", p?.carry ?? null, p?.sideModel ?? null));
  const paintWaits = () => {
    const show = !!p && !move && !p.problem && !p.cannot && !p.stays && (asking() ? whenNow() === "step" : p.follows === true);
    waitsEl.classList.toggle("hidden", !show);
    if (show) waitsEl.textContent = switchWaitsWords(cb.waits?.() ?? null, p.kind, switchSides(sw, w).to);
  };
  const paint = () => {
    const { from, to } = switchSides(sw, w);
    // Into Filament's loop, where a fold is the copy folded first, not a form a coding agent's session carries.
    const intoLoop = move ? !!move.loop : w?.question ? !!w.question.loop : !!p && !p.to?.agent;
    for (const b of [act, change, again, instead, stepAgain]) b.classList.add("hidden");
    waysEl.classList.add("hidden");
    carryEl.classList.add("hidden");
    if (move) {
      title.textContent = `Moving to ${to}`;
      msg.textContent = sw.switchFrom && move.phase !== "moving"
        ? `Filament is preparing your message from turn ${sw.switchFrom} and its attachments for ${to}. New messages wait for that reply.`
        : move.phase === "moving"
        ? `This turn ends at this step, and Filament starts the next turn on ${to}${move.carry ? `, carrying ${carrySaid(move.carry, w, { sideModel: move.sideModel, loop: intoLoop })}` : ""}.`
        : `This turn ended where you moved the chat. Filament starts the next turn on ${to}${move.carry === "handoff" || move.carry === "side" ? " once its summary is written" : move.carry === "fold" && intoLoop ? " once its copy is folded" : ""}: what you send now waits for that turn.`;
    } else if (p && p.stays) {
      title.textContent = "It switches at the next turn";
      msg.textContent = `You changed ${switchedWhat(sw.on, p)}. ${p.stays.replace(/\.$/, "")}: your next message runs on it.`;
    } else if (p && p.cannot) {
      title.textContent = "It switches at the next turn";
      msg.textContent = `This turn could not switch to ${to}: ${p.cannot.replace(/\.$/, "")}. Your next message runs on it.`;
      again.classList.remove("hidden");
    } else if (p && asking()) {
      title.textContent = "Switch now, or from the next turn?";
      msg.textContent = `You changed ${switchedWhat(sw.on, p)} while this turn runs on ${from}.`;
      const choices = whenChoices(sw, w);
      const chosen = whenNow();
      drawChoices(waysEl, choices.map((o) => h("button", {
        class: `ix-choice ix-way${o.id === chosen ? " is-on" : ""}${o.disabled ? " is-off" : ""}`,
        type: "button",
        role: "radio",
        "data-choice": o.id,
        "aria-checked": o.id === chosen ? "true" : "false",
        ...(o.disabled ? { "aria-disabled": "true" } : {}),
        onclick: () => {
          if (o.disabled || spent) return;
          kept.when = o.id;
          kept.picked = true;
          paint();
        },
      },
        h("span", { class: "ix-way-dot", "aria-hidden": "true" }),
        h("span", { class: "ix-way-text" },
          h("b", {}, o.label, o.recommended ? h("span", { class: "ix-choice-tag" }, "Recommended") : null),
          h("span", { class: "ix-way-line" }, o.line)))));
      waysEl.classList.remove("hidden");
      const carries = engine && chosen === "step";
      if (carries) {
        const opts = moveChoices(w);
        const pick = carryNow();
        const ways = w?.question ? withSidePick(opts?.ways || [], w.question, kept.model) : opts?.ways || [];
        sideRow.show(ways.find((o) => o.id === "side"));
        // The chip names who writes: the model picked, else the chat's side model, once the weighing names it.
        picker?.set(kept.model || w?.question?.side?.by || "");
        formsLead.textContent = w?.question?.loop ? `How ${to} starts` : w?.question?.resumes ? "The turns it missed go as" : `${to}'s new session carries the chat as`;
        drawChoices(formsEl, ways.map((o) => h("button", {
          class: `ix-choice${o.id === pick ? " is-on" : ""}`,
          type: "button",
          role: "radio",
          "data-choice": o.id,
          "aria-checked": o.id === pick ? "true" : "false",
          title: o.title,
          onclick: () => {
            if (spent) return;
            kept.carry = o.id;
            kept.carryPicked = true;
            paint();
          },
        }, h("b", {}, o.label), h("span", {}, o.sub), o.recommended ? h("span", { class: "ix-choice-tag" }, "Recommended") : null)));
        weighing.classList.toggle("hidden", weighed);
        formsEl.classList.toggle("hidden", !opts);
        carryEl.classList.remove("hidden");
      }
      act.textContent = chosen === "step" ? engine ? "Move at its next step" : "Switch at its next step" : "From its next turn";
      act.title = chosen === "step" ? engine ? "The turn ends at its next step, and the next starts there carrying the form chosen" : "The turn goes on on the change from its next step" : "This turn finishes as it runs now; its next turn runs on the change";
      act.disabled = spent || (carries && !weighed);
      act.classList.remove("hidden");
    } else if (p && p.follows === true) {
      title.textContent = engine ? `Moving to ${to} at its next step` : "Switching at its next step";
      msg.textContent = engine
        ? `This turn ends at its next step, and Filament starts the next turn on ${to}${p.carry ? `, carrying ${carrySaid(p.carry, w, { sideModel: p.sideModel, loop: intoLoop })}` : ""}.`
        : `You changed ${switchedWhat(sw.on, p)}: the turn follows from its next step.`;
      instead.classList.remove("hidden");
      change.classList.remove("hidden");
    } else if (p) {
      title.textContent = "From its next turn";
      msg.textContent = p.waited
        ? `You changed ${switchedWhat(sw.on, p)} for the next turn, so the ${engine ? "move" : "switch"} at its next step answered before waits for that turn too. This turn finishes as it runs now.`
        : `You changed ${switchedWhat(sw.on, p)}. This turn finishes as it runs now, and your next message runs on the change.`;
      if (p.waited) stepAgain.classList.remove("hidden");
      change.classList.remove("hidden");
    }
    const fig = w?.running && Number(w.held) > 0 ? [`This turn holds ≈${tok(Number(w.held))}`] : [];
    if (!move && w && Number(w.usable) > 0 && Number(w.window) > 0 && p?.kind !== "engine") fig.push(`${to}: its line at ${tok(Number(w.usable))} of ${tok(Number(w.window))}`);
    facts.replaceChildren(...fig.map((f) => h("span", { class: "ix-ask-fact" }, f)));
    paintWaits();
  };
  const el = h("div", { class: "ix-error ix-resume ix-ask ix-switch-now", "data-self": "", role: "group", "aria-label": "Switch while the turn runs" },
    h("div", { class: "ix-ask-top" }, h("span", { class: "ix-ask-tile", html: ICONS.arrowRightLeft }), title),
    h("span", { class: "ix-error-words" }, msg, note, waitsEl),
    waysEl,
    carryEl,
    h("div", { class: "ix-ask-foot" }, facts, h("span", { class: "ix-error-acts" }, again, instead, stepAgain, change, act)));
  paint();
  // The figures, once for the card: what the step costs, and on a move each form the next turn carries. A change the
  // turn cannot follow costs nothing now.
  if (p && !move && !p.stays && cb.weights)
    void cb.weights().catch(() => null).then((r) => {
      w = r;
      weighed = true;
      paint();
    });
  // When the next step comes moves with the turn: read again each second while the card is on screen.
  const timer = setInterval(() => (el.isConnected ? paintWaits() : clearInterval(timer)), 1000);
  /** @type {any} */ (timer)?.unref?.();
  // An answer of this card's on its way still: held here too, until it comes to something.
  if (kept.going) {
    spent = true;
    for (const b of answers) b.disabled = true;
    follow(kept.going, true);
  }
  return el;
}

/** The longest a limit card waits between looks for its reset: one drawn away stops looking within it. */
const RESET_LOOK_MS = 60_000;

/** @typedef {{ by: "retry" | "continue" | "resume", said: string }} LimitTaken */

/**
 * A switch resends the message. Resume sends "continue" when the plan resets.
 * @param {import("../../lib/accounts.js").PlanLimit} limit
 * @param {{ message: string, detail?: string, rows: () => import("../../lib/accounts.js").AgentRow[], now?: () => number,
 *   onContinue?: (upstream: string) => unknown, onCancel?: () => void, resumeAt?: () => number | null, onResume?: (at: number | null) => void,
 *   onResetCredit?: (upstream: string) => Promise<string | null>, onRetry?: () => unknown, onDismiss?: () => void,
 *   taken?: () => LimitTaken | null, onTaken?: (way: LimitTaken | null) => void,
 *   watchResume?: (paint: () => void, back: () => void) => void }} cb
 */
export function limitCard(limit, cb) {
  const now = cb.now || Date.now;
  const t = now();
  const words = limitWords(limit, t);
  const rows = cb.rows();
  const alt = alternativesOf(limit, rows);
  const from = rows.find((r) => r.upstream === limit.upstream) || null;
  const detail = h("pre", { class: "ix-detail hidden" }, [cb.message, cb.detail].filter(Boolean).join("\n\n"));
  const toggle = h("button", { class: "ghost sm ix-keep", type: "button", onclick: () => {
    detail.classList.toggle("hidden");
    toggle.textContent = detail.classList.contains("hidden") ? "Show details" : "Hide details";
  } }, "Show details");
  // One way on per card: the first one taken stands the others down, lets go of a countdown armed, and is said on the
  // card where the ways stood — a press that went, or the page's countdown that fired. The page keeps it on the turn
  // (`taken`), so the card drawn again offers none either.
  /** @type {HTMLButtonElement[]} */
  const ways = [];
  /** The way under way — a Continue's, whose Cancel stays live, or a Retry's —; null while none is.
   *  @type {"continue" | "retry" | null} */
  let going = null;
  /** The way taken, where the page keeps none for the card. @type {LimitTaken | null} */
  let own = null;
  /** The way taken: the page's word on the turn, where it keeps one. @returns {LimitTaken | null} */
  const taken = () => (cb.taken ? cb.taken() : own);
  /** A way taken here — or, null, given back — and the card painted as it stands. @param {LimitTaken | null} way */
  const keep = (way) => {
    if (cb.onTaken) cb.onTaken(way);
    else own = way;
    paintResume();
  };
  /** A Retry that went: the countdown armed is let go too. */
  const retried = () => {
    if (cb.resumeAt?.() != null) cb.onResume?.(null);
    keep({ by: "retry", said: "Sent again" });
  };
  const takenEl = h("span", { class: "ix-limit-taken muted small hidden" });
  /**
   * The button for one group of alternatives: one is named on it; several open a menu of them.
   * @param {import("../../lib/accounts.js").AgentRow[]} list @param {string} verb @param {string} went  the way
   *   said once it went @param {boolean} primary
   */
  const goButton = (list, verb, went, primary) => {
    if (!list.length || !cb.onContinue) return null;
    // The page holds a countdown armed while it takes the way, and lets it go or gives it back as the way goes: the
    // card leaves it to the page. A way it could not take (false: a turn running in the chat, a message waiting for
    // it) gives the card back as it was; a row of a menu left open, picked once a way is taken or while one is under
    // way, does nothing.
    const go = async (/** @type {import("../../lib/accounts.js").AgentRow} */ r) => {
      if (taken() || going) return;
      // A Cancel stays live — the countdown's where one is armed, else the way's own (`onCancel`) —: it stops the way
      // under way, and the card comes back as it stood.
      going = "continue";
      paintResume();
      const answer = await cb.onContinue?.(r.upstream);
      going = null;
      if (answer !== false) return keep({ by: "continue", said: `${went} ${r.name}` });
      paintResume();
    };
    const b = h("button", {
      class: `${primary ? "primary" : "ghost"} sm`,
      type: "button",
      title: list.length === 1 ? summaryWords(list[0], t) : `${list.length} of them have room`,
      onclick: () => {
        if (list.length === 1) return go(list[0]);
        menu(list.map((r) => ({ label: r.name, desc: summaryWords(r, now()), onClick: () => go(r) })), { anchor: b, side: "top", align: "start", width: 320 });
      },
    }, list.length === 1 ? `${verb} ${list[0].name}` : `${verb}…`);
    ways.push(/** @type {HTMLButtonElement} */ (b));
    return b;
  };
  const freeAt = limit.freeAt;
  /** The plan may have room again: its reset has passed — as the card was drawn, or since, while it is on screen —, no
   *  reset was said (a workspace's credits), or a reset credit has just reset it. */
  let freed = freeAt == null || freeAt <= t;
  // Armed, it says when it sends and offers the cancel; pressed again, it lets go.
  const resume = cb.onResume && !freed
    ? h("button", {
        class: `${alt.same.length || alt.other.length ? "ghost" : "primary"} sm`,
        type: "button",
        onclick: () => {
          cb.onResume?.((cb.resumeAt?.() ?? null) != null ? null : freeAt);
          paintResume();
        },
      })
    : null;
  const stopWay = cb.onCancel
    ? h("button", { class: "ghost sm hidden", type: "button", title: "Cancel the switch. The chat keeps its model and nothing is sent.", onclick: () => cb.onCancel?.() }, "Cancel")
    : null;
  /** The card as it stands: its ways — none once one is taken, which it says; the countdown's Cancel, or the way's own,
   *  alone while a Continue is under way —, and its Resume as the page has the countdown. */
  const paintResume = () => {
    if (!freed && freeAt != null && now() >= freeAt) return atReset();
    const armed = cb.resumeAt?.() ?? null;
    const way = taken();
    for (const b of ways) b.disabled = !!way || (going != null && !(going === "continue" && b === resume && armed != null));
    takenEl.textContent = way?.said || "";
    takenEl.classList.toggle("hidden", !way);
    stopWay?.classList.toggle("hidden", going !== "continue" || armed != null);
    if (!resume || freeAt == null) return;
    // Past the reset no countdown is offered for a time gone: one armed says itself until it fires or is let go.
    resume.classList.toggle("hidden", freed && armed == null);
    resume.textContent = armed != null ? `Resumes at ${whenWords(armed, now())} · Cancel` : `Resume at ${whenWords(freeAt, t)}`;
    resume.title = armed != null ? "Cancel: nothing is sent at the reset" : "Send “continue” in this chat once the plan is free again — while this tab stays open";
  };
  if (resume) ways.push(/** @type {HTMLButtonElement} */ (resume));
  // A Retry the page could not send (a turn still running in the chat, the send refused it before it went) leaves the
  // card as it was, its Resume armed; while the send answers, the ways stand down.
  const retryOnce = () => {
    if (taken() || going) return;
    /** @param {unknown} went */
    const answered = (went) => {
      going = null;
      if (went !== false && typeof went !== "string") return retried();
      paintResume();
    };
    const went = cb.onRetry?.();
    if (!(went instanceof Promise)) return answered(went);
    going = "retry";
    paintResume();
    void went.then(answered, () => answered(false));
  };
  const retry = cb.onRetry ? h("button", { class: `ghost sm${freed ? "" : " hidden"}`, type: "button", onclick: retryOnce }, "Retry") : null;
  if (retry) ways.push(/** @type {HTMLButtonElement} */ (retry));
  const credits = from?.type === "codex" ? from.account?.resetCredits?.available || 0 : 0;
  // Offered while the plan's reset is still to come: past it the plan may have room again, whatever its account said
  // last, and Retry is the way on.
  const credit = cb.onResetCredit && from && credits > 0 && from.account?.spent && !(freeAt != null && freeAt <= t)
    ? h("button", {
        class: "ghost sm",
        type: "button",
        title: `${credits} left: resets the plan's windows now`,
        onclick: async () => {
          const outcome = await cb.onResetCredit?.(from.upstream);
          if (outcome !== "reset" && outcome !== "alreadyRedeemed") return;
          // The plan is free now: the countdown has nothing left to wait for, and Retry is the way on.
          freed = true;
          if (cb.resumeAt?.() != null) cb.onResume?.(null);
          resume?.classList.add("hidden");
          credit?.classList.add("hidden");
          retry?.classList.remove("hidden", "ghost");
          retry?.classList.add("primary");
        },
      }, "Use a reset credit")
    : null;
  if (credit) ways.push(/** @type {HTMLButtonElement} */ (credit));
  const line = [words.free, words.why].filter(Boolean).join(" ");
  const lineEl = line ? h("span", { class: "ix-limit-line" }, line) : null;
  /** The reset has come while the card is on screen: Retry takes the countdown's place — the way on, where Resume was
   *  —, no reset credit is offered, and the line says the plan has reset. */
  const atReset = () => {
    freed = true;
    credit?.classList.add("hidden");
    if (retry) {
      retry.classList.remove("hidden");
      if (resume?.classList.contains("primary")) {
        retry.classList.remove("ghost");
        retry.classList.add("primary");
      }
    }
    if (lineEl) lineEl.textContent = [limitWords(limit, Math.max(now(), freeAt ?? 0)).free, words.why].filter(Boolean).join(" ");
    paintResume();
  };
  const el = h("div", { class: "ix-error ix-limit", "data-self": "" },
    h("span", { class: "ix-error-ic", html: ICONS.gauge }),
    h("span", { class: "ix-limit-text" }, h("b", { class: "ix-limit-title" }, words.title), lineEl),
    h("div", { class: "ix-limit-ways" },
      goButton(alt.same, "Switch to", "Switched to", true),
      goButton(alt.other, "Continue with", "Continued with", !alt.same.length),
      resume,
      stopWay,
      credit,
      retry,
      takenEl,
      h("span", { class: "grow" }),
      toggle,
      cb.onDismiss ? h("button", { class: "ghost sm ix-keep", type: "button", onclick: cb.onDismiss }, "Dismiss") : null),
    detail);
  paintResume();
  // Only a refused switch can reactivate this card.
  cb.watchResume?.(paintResume, () => (taken()?.by === "continue" ? keep(null) : paintResume()));
  // The reset is looked for while the card is on the page: at its time, a minute at most between looks — a card drawn
  // away looks no more.
  const watchReset = () => {
    if (freed || freeAt == null) return;
    const wait = freeAt - now();
    if (wait <= 0) return atReset();
    const timer = /** @type {any} */ (setTimeout(() => (el.isConnected ? watchReset() : undefined), Math.min(wait, RESET_LOOK_MS)));
    timer?.unref?.();
  };
  watchReset();
  return el;
}

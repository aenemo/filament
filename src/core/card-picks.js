// @ts-check
// What a card recommends, and what Filament answers in its place (the owner's of 12-07: "an automatic handoff strategy
// which does not need an input", with Settings › Experimental's Ask before a handoff and Ask before compacting off):
// one rule for both, so the card's Recommended and the answer Filament gives with no card never part. The page keeps
// the same rule in src/ui/lib/card-picks.js (the layers keep the page and the server apart); test/card-picks.test.js
// holds the two equal. Pure.

/** The forms a coding agent's fresh session carries the chat in, fullest first (session-settings.js `CARRY_FORMS`). */
export const FORMS_FULLEST = Object.freeze(["plain", "fold+2", "fold", "words"]);

/** @param {number | null} tokens @param {{ usable?: number | null, maxInput?: number | null }} limits */
export function transferFits(tokens, { usable, maxInput }) {
  return !tokens || ((!usable || tokens < usable) && (maxInput == null || tokens <= maxInput));
}

/** @typedef {{ tokens?: number, whole?: number, fixed?: number }} TransferWeight */
/** @param {TransferWeight | undefined} form @param {number | null} [own] */
export function transferTokens(form, own = null) {
  if (!form) return null;
  if (Number(form.whole) > 0) return Number(form.whole) + Math.max(0, (own ?? 0) - (Number(form.fixed) || 0));
  return Number(form.tokens) > 0 ? Number(form.tokens) + (own ?? (Number(form.fixed) || 0)) : null;
}

/**
 * The form a fresh session carries the chat in: from `start` down, the fullest that fits under the line once its own
 * prompt and tools (`own`) are counted; null where none does. A form nobody weighed fits: nothing says it does not.
 * @param {Record<string, TransferWeight | undefined> | null} forms  what each form's history weighs
 * @param {{ start: string, usable: number | null, maxInput?: number | null, own?: number | null }} o
 * @returns {string | null}
 */
export function fullestFitting(forms, { start, usable, maxInput, own = null }) {
  const from = Math.max(0, FORMS_FULLEST.indexOf(start));
  return FORMS_FULLEST.slice(from).find((id) => transferFits(transferTokens(forms?.[id], own), { usable, maxInput })) ?? null;
}

/**
 * The way a switch carries the chat over to the side switched to (app/sessions/switch-question.js `SwitchQuestion`), one
 * order into Filament's loop and into a coding agent (the lead's X12 B0–B5, B8): back in an agent's session that is
 * still up, the turns it missed (B0); a window the instant fold takes within its line, as that fold, no model call
 * (B1); else a summary by the side that answered last, from its warm cache (B2); else the copy folded where that fits —
 * into the loop the instant fold past its line, into an agent's fresh session its form, whole on another login of the
 * same agent (`account`), else the chat's where a layer chose one (`suggested`), else Folded, each stepping down to the
 * fullest that fits (B3); else the side model's summary (B4); else the copy as it stands into the loop, the smallest
 * form into an agent, the side switched to making room at its own line (B5). Before all of these, where the copy starts
 * at a pointer and the agent that compacted can write the summary in the session that holds what it left out
 * (`handoff.holds`), that summary: every other way leaves those turns sealed in that session (the lead's reply to
 * lt_bdb559f7).
 * @param {any} q  the switch's question
 * @param {{ forms?: Record<string, TransferWeight | undefined> | null }} [o]  `forms`: what each form's history
 *   weighs in the fresh session, its own prompt and tools aside (`q.own`)
 * @returns {string}  into the loop one of switch-question.js `LOOP_CARRIES`, into a coding agent one of `AGENT_CARRIES`
 */
export function switchPick(q, { forms = null } = {}) {
  const usable = Number(q?.usable) > 0 ? Number(q.usable) : null;
  const warm = !!q?.handoff && q.handoff.cache?.state === "warm";
  const instant = q?.fold?.instant === true;
  if (q?.handoff?.holds && !q.resumes) return "handoff";
  if (q?.loop) {
    const folds = !!q.fold && transferFits(Number(q.fold.after), q);
    if (folds && instant) return "fold";
    if (warm) return "handoff";
    if (folds) return "fold";
    if (q.side) return "side";
    return "send";
  }
  const start = q?.account ? "plain" : FORMS_FULLEST.includes(q?.suggested) ? String(q.suggested) : "fold";
  if (q?.resumes) return start;
  const fitting = fullestFitting(forms, { start, usable, maxInput: q?.maxInput, own: Number(q?.own) || null });
  if (fitting && instant) return fitting;
  if (warm) return "handoff";
  if (fitting) return fitting;
  if (q?.side) return "side";
  return "words";
}

/**
 * What a switch's answer does, as the card's press does it: `room`, the room made before the message goes — the handoff by
 * the side that answered last, the side model's summary, or, into Filament's loop alone, the instant fold of its copy —;
 * else the message goes past the question (`send`), or with the form a coding agent's fresh session carries (`carry`;
 * Folded is one of those, into an agent).
 * @param {string} pick  `switchPick`'s, or the person's on the card @param {any} q  the switch's question
 * @returns {{ room: "handoff" | "side" | "fold" } | { send: true } | { carry: string }}
 */
export function switchWay(pick, q) {
  if (pick === "handoff" && q?.handoff) return { room: "handoff" };
  if (pick === "side" && q?.side) return { room: "side" };
  if (pick === "fold" && q?.loop && q.fold) return { room: "fold" };
  if (pick === "send") return { send: true };
  return { carry: pick };
}

/**
 * The form a coding agent's lost session starts its new one in (the card's `lost`): the fullest that fits under the
 * line, else the form the server named (`carry`), else Whole. Each form is weighed as the chat's preview sweeps it
 * (`whole`, else its history and what rides beside it), shifted by what the question weighed beyond the server's own
 * form (`tokens`): the preview weighs the copy with no message, the question with the one sent.
 * @param {Record<string, { tokens?: number, fixed?: number, whole?: number } | undefined> | null} sweep
 * @param {{ carry?: string | null, tokens?: number | null, usable?: number | null, maxInput?: number | null }} ask
 * @returns {string}
 */
export function carryPick(sweep, { carry = null, tokens = null, usable = null, maxInput = null }) {
  const base = carry ? transferTokens(sweep?.[carry]) : null;
  const shift = base && Number(tokens) > base ? Number(tokens) - base : 0;
  const weighed = Object.fromEntries(FORMS_FULLEST.map((id) => {
    const w = transferTokens(sweep?.[id]);
    return [id, { tokens: w == null ? 0 : w + shift }];
  }));
  return fullestFitting(weighed, { start: "plain", maxInput, usable: Number(usable) > 0 ? Number(usable) : null }) || (carry && FORMS_FULLEST.includes(carry) ? carry : "plain");
}

/**
 * The kind of compaction a chat chose, as the card names it: the instant fold (`context.compaction.method` fold), or one
 * summary by the same model or by a side model (`context.compaction.writer`); null where it chose neither, and the
 * cache decides (`roomPick`).
 * @param {{ method?: unknown, writer?: unknown } | null | undefined} compaction  the chat's `context.compaction`
 * @returns {"same" | "side" | "fold" | null}
 */
export function chosenKind(compaction) {
  if (compaction?.method === "fold") return "fold";
  return compaction?.writer === "session" ? "same" : compaction?.writer === "model" ? "side" : null;
}

/**
 * The way a coding agent's session makes room now, by the plan's `agent`: the plan's — but a suggested Self whose
 * cache has gone cold since the plan was weighed is Filament's way (Ours), as the server would say now.
 * @param {any} a  the plan's `agent` @param {number} now
 * @returns {"own" | "self" | "ours"}
 */
export const wayNow = (a, now) => (a.suggested && a.way === "self" && Number(a.warmUntil) <= now ? "ours" : a.way);

/**
 * The way the compaction card recommends, from the server's plan (app/sessions/compactor.js `plan`), or null where none
 * can run. A coding agent's own way where it takes one now (`wayNow`), else the kind the chat chose (`chosen`), else by
 * the cache — the same model while its cache is warm, else the side model —, else the instant fold; the fold only
 * where what it leaves stays within the instant line. A coding agent's session has no same model's kind of Filament's:
 * the agent writing it is its own way. Where what the chat sends ahead of its history changed (`changed`): the instant
 * fold, else the side model's summary — the kind the chat chose first where it is one of them —, and never an agent's
 * own compaction, whose session goes on keeping what it already loaded in its old form.
 * @param {{ plan: any, agent: boolean, now: number, chosen?: string | null, changed?: boolean, allowed?: string[] | null }} o
 * @returns {"way:own" | "way:self" | "same" | "side" | "fold" | null}
 */
export function roomPick({ plan, agent, now, chosen = null, changed = false, allowed = null }) {
  if (!plan?.native || !plan.methods) return null;
  const a = agent ? plan.agent || null : null;
  const w = plan.writers || {};
  const fold = plan.methods.fold;
  const kinds = a ? ["side", "fold"] : ["same", "side", "fold"];
  /** Whether a way can run now and may be chosen for the person. @param {string | null} id */
  const can = (id) => {
    if (!id || (allowed && !allowed.includes(id))) return false;
    if (id === "way:own") return !!a?.own && !changed;
    if (id === "way:self") return !!a?.self;
    if (!kinds.includes(id)) return false;
    if (id === "fold") return !!fold?.possible && fold.instant === true;
    return !!(id === "same" ? w.session : w.side)?.possible;
  };
  const takes = a ? wayNow(a, now) : "ours";
  const byCache = plan.recommended === "session" ? "same" : plan.recommended === "model" ? "side" : null;
  const order = changed ? [chosen === "fold" || chosen === "side" ? chosen : null, "fold", "side"] : [takes !== "ours" ? `way:${takes}` : null, chosen, byCache, "fold"];
  return /** @type {"way:own" | "way:self" | "same" | "side" | "fold" | null} */ (order.find(can) || null);
}

/**
 * The way Filament makes room with where the one recommended cannot be taken (`roomPick` null, or each it gave failed
 * and was struck from the plan): any way that can run, the costly and the long ones among them, before a message waits
 * on a card nobody asked for (the owner's of 12-07: "there should be fallbacks just in case one strategy about
 * compaction of handoff fails it tries the next one in order"). A coding agent's own ways first (its own compaction
 * never after a change in what it is sent ahead), then the same model's summary on a cold cache, the side model's, and
 * the instant fold past its line — never one switched off (`instantTokens` 0), which the card does not offer. Null where
 * none can run.
 * @param {{ plan: any, agent: boolean, changed?: boolean }} o
 * @returns {"way:own" | "way:self" | "same" | "side" | "fold" | null}
 */
export function roomLastResort({ plan, agent, changed = false }) {
  if (!plan?.native || !plan.methods) return null;
  const a = agent ? plan.agent || null : null;
  const w = plan.writers || {};
  /** @type {["way:own" | "way:self" | "same" | "side" | "fold", boolean][]} */
  const ways = [
    ["way:own", !!a?.own && !changed],
    ["way:self", !!a?.self],
    ["same", !a && !!w.session?.possible],
    ["side", !!w.side?.possible],
    ["fold", !!plan.methods.fold?.possible && (plan.methods.fold.instant === true || Number(plan.instantTokens) > 0)],
  ];
  return ways.find(([, can]) => can)?.[0] ?? null;
}

/**
 * What the card that asks before a message recommends, by why it asks (`kind`): past the line (`size`), the way to make
 * room (`roomPick`), or null where none can run; after a break (`cold`) and for a coding agent's lost session (`lost`),
 * Send it as it is (`send`); after a change in what the chat sends ahead (`changed`), the way to make room, else Send it
 * as it is.
 * @param {"size" | "cold" | "lost" | "changed"} kind @param {Parameters<typeof roomPick>[0]} o
 * @returns {"send" | ReturnType<typeof roomPick>}
 */
export function askPick(kind, o) {
  if (kind === "cold" || kind === "lost") return "send";
  if (kind === "changed") return roomPick({ ...o, changed: true }) || "send";
  return roomPick(o);
}

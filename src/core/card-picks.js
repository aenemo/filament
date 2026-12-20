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
 * order into Filament's loop and into a coding agent, cheapest first (the owner's of 12-19): back in an agent's session
 * that is still up, the turns it missed (B0); a window whose turns weigh within the instant line whole (`small`), as it
 * stands — no summary costs less, and nothing is lost (B1); else a summary by the side that answered last, from its warm
 * cache (B2); else the fold within the instant line, no model call (B3); else the side model's summary (B4); else the
 * fold past its line where it fits — into an agent's fresh session the chat's form where a layer chose one
 * (`suggested`), else Folded, each stepping down to the fullest that fits (B5); else the copy as it stands into the
 * loop, the smallest form into an agent, the side switched to making room at its own line (B6). Another login of the
 * same agent (`account`) goes by the same order. Before all of these, where the copy starts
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
  const small = q?.small === true;
  if (q?.handoff?.holds && !q.resumes) return "handoff";
  if (q?.loop) {
    const folds = !!q.fold && transferFits(Number(q.fold.after), q);
    if (small && transferFits(Number(q.held) || null, q)) return "send";
    if (warm) return "handoff";
    if (folds && instant) return "fold";
    if (q.side) return "side";
    if (folds) return "fold";
    return "send";
  }
  const start = FORMS_FULLEST.includes(q?.suggested) ? String(q.suggested) : "fold";
  if (q?.resumes) return start;
  const fit = { usable, maxInput: q?.maxInput, own: Number(q?.own) || null };
  if (small && fullestFitting(forms, { start: "plain", ...fit }) === "plain") return "plain";
  if (warm) return "handoff";
  const fitting = fullestFitting(forms, { start, ...fit });
  if (fitting && instant) return fitting;
  if (q?.side) return "side";
  if (fitting) return fitting;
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
 * The way to make room on Filament's copy where no cache is warm to write a summary from, cheapest first (the order the
 * owner approved on 12-19): the instant fold, the side model's summary, the fold past its line; else Send it as it is.
 * @param {any} plan @param {(id: string) => boolean} may  whether a way may be chosen
 * @returns {"send" | "side" | "fold"}
 */
function copyPick(plan, may) {
  const fold = plan.methods.fold;
  if (fold?.possible && fold.instant === true && may("fold")) return "fold";
  if (plan.writers?.side?.possible && may("side")) return "side";
  if (fold?.possible && Number(plan.instantTokens) > 0 && may("fold")) return "fold";
  return "send";
}

/**
 * The way a coding agent's session makes room before the chat's model changes on it (`model`, the owner's of 12-19), by
 * a switch's order: while its cache is warm, the agent writes the summary on the model it ran on — Filament's, else its
 * own compaction —; else on Filament's copy (`copyPick`).
 * `allowed`: the ways its question offers, where it names them.
 * @param {{ plan: any, now: number, allowed?: string[] | null }} o
 * @returns {"send" | "way:own" | "way:self" | "side" | "fold"}
 */
export function modelPick({ plan, now, allowed = null }) {
  if (!plan?.native || !plan.methods) return "send";
  const a = plan.agent || null;
  const may = (/** @type {string} */ id) => !allowed || allowed.includes(id);
  const warm = !!a && Number(a.warmUntil) > now;
  if (warm && a.self && may("way:self")) return "way:self";
  if (warm && a.own && may("way:own")) return "way:own";
  return copyPick(plan, may);
}

/**
 * The way a coding agent's session whose cache went cold makes room before it goes on, where Settings › Experimental ›
 * Start fresh after a cold cache is on (`fresh`; the owner's of 12-19: "coding agent sessions whose cache has expired and
 * needs to be resumed should start a fresh session with instant fold"): room made on Filament's copy (`copyPick`), from
 * which its next turn starts a fresh session — never from the agent's own cache, which is gone. Where what the agent
 * holds is within the instant line, or no more than a fresh session would write (`small`), it goes on as it stands. Off,
 * or where its session holds turns Filament's copy has only a pointer to (no `fresh`), Send it as it is.
 * @param {{ plan: any, fresh?: boolean, small?: boolean, allowed?: string[] | null }} o
 * @returns {"send" | "side" | "fold"}
 */
export function coldPick({ plan, fresh = false, small = false, allowed = null }) {
  if (!fresh || small || !plan?.native || !plan.methods) return "send";
  return copyPick(plan, (id) => !allowed || allowed.includes(id));
}

/**
 * The way a coding agent's chat is reset (`/reset`, the context popover's Reset; the owner's of 12-19: "create a handoff
 * with our desired strategies … a new session in coding agents"), by a handoff's order past the copy whole within the
 * instant line, which the caller weighs: the agent's summary from its warm cache, else room made on Filament's copy
 * (`copyPick`) — never the agent's own compaction, which keeps its session —; else the copy as it stands (`plain`).
 * @param {{ plan: any, now: number }} o
 * @returns {"plain" | "way:self" | "side" | "fold"}
 */
export function resetPick({ plan, now }) {
  if (!plan?.native || !plan.methods) return "plain";
  const a = plan.agent || null;
  if (a?.self && Number(a.warmUntil) > now) return "way:self";
  const pick = copyPick(plan, () => true);
  return pick === "send" ? "plain" : pick;
}

/**
 * What the card that asks before a message recommends, by why it asks (`kind`): past the line (`size`), the way to make
 * room (`roomPick`), or null where none can run; after a break (`cold`), `coldPick`; for a coding agent's lost session
 * (`lost`), Send it as it is (`send`); after a change in what the chat sends ahead (`changed`), the way to make room,
 * else Send it as it is; before the model changes on a coding agent's session (`model`), `modelPick`.
 * @param {"size" | "cold" | "lost" | "changed" | "model"} kind
 * @param {Parameters<typeof roomPick>[0] & { fresh?: boolean, small?: boolean }} o
 * @returns {"send" | ReturnType<typeof roomPick>}
 */
export function askPick(kind, o) {
  if (kind === "model") return modelPick(o);
  if (kind === "cold") return coldPick(o);
  if (kind === "lost") return "send";
  if (kind === "changed") return roomPick({ ...o, changed: true }) || "send";
  return roomPick(o);
}

// @ts-check
// The composer knows which archived turn owns each opening, even when identical messages straddle a fold.
import { hash as digest } from "node:crypto";
import { applyUserBlock, isBlockEligibleUser, memoryBlock, messageHash, storedBlocks } from "../../services/memory/brain.js";
import { refusedTurn } from "../sessions/shapes.js";
import { effortMark, isEffortMark } from "../../core/effort-marks.js";
import { withSaid } from "./turn-said.js";

/** @typedef {{ text: string, kind: string }} Addition */
/** @typedef {{ at: number, turn: number, part: string }} Gap */

/** Open just the visible references in one query. A damaged row must not hide the others. */
function bodies(archive, owners) {
  if (!archive.messageTexts) return null;
  const hashes = [];
  for (const { opening, said } of owners) {
    if (opening?.memory) hashes.push(opening.memory);
    if (said?.hash) hashes.push(said.hash);
  }
  try {
    return archive.messageTexts(hashes);
  } catch {
    return null;
  }
}

function contentOf(archive, hash, texts) {
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return null;
  try {
    const raw = texts ? texts.get(hash) : JSON.stringify(archive.getMessage(hash)?.message);
    if (!raw || digest("sha256", raw, "hex") !== hash) return null;
    const m = JSON.parse(raw);
    if (m?.role === "user" && Array.isArray(m.content)) return m.content;
  } catch {}
  return null;
}

/** A turn's start words, with the effort mark restored as a mark. */
export function readSaid(archive, ref, rows = null) {
  const content = contentOf(archive, ref.hash, rows);
  if (!content?.length || !Number.isInteger(ref.head) || ref.head < 0) return null;
  const mark = content.find(isEffortMark);
  const blocks = mark ? content.slice(0, -1) : content;
  if ((mark && mark !== content.at(-1)) || ref.head > blocks.length || blocks.some(b => b?.type !== "text" || typeof b.text !== "string")) return null;
  const texts = blocks.map(b => b.text);
  return { head: texts.slice(0, ref.head), tail: texts.slice(ref.head), ...(mark ? { mark: effortMark(mark.effort, mark.top, mark.on) } : {}) };
}

const originOf = chain => chain.meta?.projectChange ?? chain.meta?.openingOrigin;
const standing = b => b.kind === "briefing" || b.kind === "goal";

/** @returns {Addition[] | null} */
function additions(archive, chain, ref, texts = null) {
  if (!ref) return [];
  if (ref.v !== 1) return null;
  if (!("memory" in ref)) return [];
  const blocks = contentOf(archive, ref.memory, texts);
  if (!blocks?.length || !blocks.every(b => typeof b?.text === "string" && b.text && typeof b.kind === "string")) return null;
  // Match the memory exclusions of moveChain, including for a fork of a moved chat.
  return ref.project === originOf(chain) ? blocks : blocks.filter(b => ["goal", "load", "tool", "recall"].includes(b.kind));
}

/** Weigh the same visible openings, without reading records that cannot carry a goal or briefing. */
export function standingOf(archive, chain, owners) {
  return owners.flatMap(({ opening }) => opening?.standing ? (additions(archive, chain, opening) || []).filter(standing) : []);
}

function keepOpening(archive, chain, content, said) {
  const saved = content.length ? archive.putMessage("user", { role: "user", content }) : null;
  return { v: 1, ...(saved && { memory: saved.hash, project: originOf(chain) }), ...(content.some(standing) && { standing: true }), ...(said && { said: true }) };
}

/** After a clock correction, prefer the recorded occurrence to an ambiguous timestamp. */
function ownersByTime(turns) {
  const starts = [];
  for (const [i, turn] of turns.entries()) {
    const at = turn.startedAt;
    if (!at) continue;
    const prev = starts.at(-1);
    if (prev && prev.at > at) return nth => nth - 1;
    if (prev && prev.at === at && prev.last === i - 1) prev.last = i;
    else starts.push({ at, first: i, last: i });
  }
  return (nth, created) => {
    if (!created || !turns[nth - 1]?.startedAt) return nth - 1;
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid].at <= created) lo = mid + 1;
      else hi = mid;
    }
    const group = starts[lo - 1];
    return group ? Math.min(group.last, Math.max(group.first, nth - 1)) : -1;
  };
}

/** A summary or a joined pause can restart the old count. Use each slot's write time to disambiguate. */
function legacyAdditions(archive, owners, blocks) {
  const content = new Map();
  const wanted = new Set(Object.keys(blocks).map(key => key.split("#", 1)[0]));
  if (!wanted.size) return content;
  const copies = new Map();
  const keys = new Map();
  for (const [hash, raw] of archive.messageTexts(owners.map(t => t.userHash))) {
    const user = JSON.parse(raw);
    if (isBlockEligibleUser(user, "anthropic")) keys.set(hash, messageHash(user));
  }
  for (const t of owners) {
    const h = keys.get(t.userHash);
    if (!wanted.has(h)) continue;
    if (!copies.has(h)) copies.set(h, []);
    copies.get(h).push(t);
  }
  const read = storedBlocks(blocks);
  for (const [h, turns] of copies) {
    const ownerAt = ownersByTime(turns);
    for (let nth = 1; nth <= turns.length; nth++) {
      read(h, nth, true, (b, kind) => {
        const i = ownerAt(nth, b.created);
        if (i < nth - 1 || !b.text) return;
        const t = turns[i];
        if (!content.has(t)) content.set(t, []);
        content.get(t).push({ text: b.text, kind });
      });
    }
  }
  return content;
}

/**
 * What memory's pass added to a message the loop sends, as the request's copy `sent` holds it: the message's content
 * with the additions where they went, null where nothing was added, `unkept` where the copy differs in another way.
 * @param {any} own  the loop's message @param {any} sent
 * @returns {{ content: any } | { unkept: true } | null}
 */
export function additionsTo(own, sent) {
  if (JSON.stringify(own) === JSON.stringify(sent)) return null;
  const a = own?.content, b = sent?.content;
  if (JSON.stringify({ ...own, content: null }) !== JSON.stringify({ ...sent, content: null })) return { unkept: true };
  if (typeof a === "string") {
    // A block goes on a string after a blank line, at its end or ahead of a later one (memory/brain.js applyUserBlock).
    if (typeof b !== "string") return { unkept: true };
    const parts = a.split("\n\n");
    let i = 0;
    for (const part of b.split("\n\n")) if (i < parts.length && part === parts[i]) i++;
    return i === parts.length ? { content: b } : { unkept: true };
  }
  if (!Array.isArray(a) || !Array.isArray(b)) return { unkept: true };
  const content = [];
  let i = 0;
  for (const block of b) {
    if (i < a.length && JSON.stringify(block) === JSON.stringify(a[i])) content.push(a[i++]);
    else if (block?.type === "text") content.push(block);
    else return { unkept: true };
  }
  return i === a.length ? { content } : { unkept: true };
}

/** Include hidden turns so Undo and forks recover their original placements. */
export function adoptOpenings(archive, chain, turns, viewed = turns) {
  if (chain.meta?.loopPrefix || chain.meta?.openingUpgrade != null) return;
  const owners = turns.filter(t => !t.meta?.command);
  const imported = Number(chain.meta?.importedThrough) || 0;
  if (!owners.some(t => !t.meta?.opening && t.n > imported && typeof t.meta?.facts?.agentSession !== "boolean")) return;
  const blocks = archive.blocksFor(chain.id, { dated: true });
  if (!Object.keys(blocks).length && !owners.some(t => !t.meta?.opening && (t.finished || t.workCount))) return;
  const content = legacyAdditions(archive, owners, blocks);
  const updated = new Map();
  archive.transaction(() => {
    for (const t of owners) {
      if (t.meta?.opening || refusedTurn(t) || (!content.has(t) && !t.meta?.said)) continue;
      const opening = keepOpening(archive, chain, content.get(t) || [], t.meta?.said);
      archive.mergeTurnMeta(t.turnId, { opening });
      updated.set(t.turnId, opening);
    }
    archive.mergeMeta(chain.id, { openingUpgrade: true });
  });
  for (const t of owners) if (updated.has(t.turnId)) t.meta.opening = updated.get(t.turnId);
  // A turn cut short before restart has its own copy of the metadata.
  for (const t of viewed) if (t.meta?.cutOff && updated.has(t.turnId)) t.meta.opening = updated.get(t.turnId);
}

/**
 * Keep only additions. The archive already holds the original message, the work, and the answer.
 * @param {any} archive @param {any} chain @param {import("../sessions/compose.js").Composition} c
 * @param {any} [continued] the opening of a turn continued from its work
 * @param {Gap[]} [missing]
 */
export function openingsOf(archive, chain, c, continued, missing = []) {
  const owners = c.openings.slice();
  const newest = c.body?.messages.at(-1);
  const original = newest && { ...newest, content: Array.isArray(newest.content) ? newest.content.slice() : newest.content };
  if (continued) owners.push({ at: c.body.messages.length - 1, turnId: continued.turnId, n: continued.n, opening: continued.meta?.opening, said: continued.meta?.said });
  const messages = owners.map(o => {
    const m = c.body.messages[o.at];
    // Keep start lines out of the raw turns a separate summary writer reads.
    if (m && (o.opening || o.said)) c.body.messages[o.at] = { ...m };
    return c.body.messages[o.at];
  });
  /** @type {(Addition & { order: number })[]} */
  const fresh = [];
  /** @type {Set<number> | undefined} */
  let folded;
  return {
    missing,
    allow: /** @type {Set<string> | null} */ (new Set()),
    restored: false,
    said: 0,
    summary: c.summary,
    original: () => original && archive.putMessage("user", original).hash,
    positions: owners.flatMap(({ turnId, at, n, joined, retyped }) => retyped ? [] : [[turnId, at, n, Number(!!joined)]]),
    shownResults: c.shownResults,
    hiddenThinking: c.hiddenThinking,
    folded(i) {
      folded ??= new Set(c.report?.turns.filter(t => t.shape !== "raw").map(t => t.n));
      return folded.has(c.places[i]);
    },
    notice: /** @type {{ pin: string, hash: string } | undefined} */ (undefined),
    files: new Map(),
    before(order) {
      const next = fresh.find(b => b.order > order);
      return next ? memoryBlock(next.kind, next.text) : null;
    },
    add(kind, text, order) {
      const i = fresh.findIndex(b => b.order > order);
      fresh.splice(i < 0 ? fresh.length : i, 0, { kind, text, order });
    },
    keep(said) {
      const content = fresh.map(({ kind, text }) => ({ kind, text }));
      return keepOpening(archive, chain, content, said);
    },
    /** @param {any} body @param {Set<string> | null} allow @param {Addition[]} placed */
    restore(body, allow, placed) {
      if (this.restored) return 0;
      this.restored = true;
      this.allow = allow;
      const texts = bodies(archive, owners);
      for (const [i, { at, n, opening, said }] of owners.entries()) {
        const m = messages[i];
        if (!opening && !said) continue;
        // A local command can remove a pair of messages. Never give the attachment to its neighbour.
        const pos = body.messages[at] === m ? at : body.messages.indexOf(m);
        if (pos < 0 || m?.role !== "user") {
          missing.push({ at, turn: n, part: "message" });
          continue;
        }
        const copy = { ...m, content: Array.isArray(m.content) ? m.content.slice() : m.content };
        const blocks = allow?.size === 0 ? [] : additions(archive, chain, opening, texts);
        if (!blocks) missing.push({ at: pos, turn: n, part: "memory" });
        else for (const b of blocks) {
          if (allow && !allow.has(b.kind)) continue;
          if (applyUserBlock({ messages: [copy] }, 0, b.text, b.kind)) placed.push(b);
        }
        if (said || opening?.said) {
          const start = said && readSaid(archive, said, texts);
          if (start) {
            copy.content = withSaid(copy, start).content;
            if (said.files) {
              const { head, hashes } = said.files;
              const told = this.files.get(head) || Object.create(null);
              this.files.set(head, Object.assign(told, hashes));
            }
            if (said.notice) this.notice = said.notice;
            this.said++;
          } else missing.push({ at: pos, turn: n, part: "start" });
        }
        // A resumed turn shares this message object. Its archive content array stays untouched.
        m.content = copy.content;
      }
      return placed.length;
    },
  };
}

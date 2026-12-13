// @ts-check
// The left bar's moves (the Designer's of 10-27, "one chat, one place"): a chat rises out of its project into Now when
// its work starts and goes home after its quiet minute, and the bar draws its lists anew whole each time. Before a draw
// the bar notes where each of its marked parts stands (`data-flip`); after it, every part that moved slides from where
// it stood (FLIP), and a chat that changed place is carried between the two over the bar — a lifted copy picked up
// where it stood, set down where it lands, the row itself shown once it is there — as each list clips what scrolls out
// of it. A place scrolled out of view is met at its list's edge, and a folded project's chat rises out of its head and
// drops back into it: the list never scrolls by itself. Motion Reduced: a short fade where a chat lands; Off: nothing.
// A part that goes simply goes, and a draw that brings or takes many at once (a filter, the archive) has no motion.
// The pointer on the bar, or on a menu it opened, holds the moves; a press on its rows holds their redraw (`barHold`).

/** A part's place before a draw: its box, itself, the box of the list that scrolls it, and whether it stands in Now. */
/** @typedef {{ r: DOMRect, el: Element, box: DOMRect | null, inNow: boolean }} Place */
/** @typedef {{ left: number, top: number, width: number, height: number }} Box */

/** Aqua's spring (`--aq-ease`): quick away, settling in. */
const EASE = "cubic-bezier(0.25, 1, 0.5, 1)";
const FLIGHT_MS = 420;
const SLIDE_MS = 300;
/** More parts than this coming or going in one draw is a new list, drawn still. */
const MOST = 24;
/** The list that scrolls the bar's parts: Now and the projects in one (the owner's of 11-01). */
const LISTS = ".sess-scroll";

/** Element.animate runs outside the CSS rule that holds a hidden page still. @returns {string} */
export const motion = () =>
  typeof document === "undefined" || document.documentElement?.hasAttribute?.("data-out-of-sight") ? "off" : document.documentElement?.dataset?.motion || "full";

/**
 * The parts landing now, by their `data-flip`: each is kept out of sight by a rule of the flight layer's own until its
 * copy sets it down — a draw in mid-flight (Now's round line moving on) makes the row anew, and the new one must not
 * stand there before its copy does.
 * @type {Map<string, number>}
 */
const landing = new Map();
/** The rule that keeps them out of sight. @type {HTMLStyleElement | null} */
let landingRule = null;
/** @param {HTMLElement} layer */
function paintLanding(layer) {
  const rule = landingRule || document.createElement("style");
  if (!landingRule) {
    landingRule = rule;
    layer.append(rule);
  }
  rule.textContent = [...landing.keys()].map((k) => `.side-frame [data-flip="${CSS.escape(k)}"]`).join(", ") + (landing.size ? " { visibility: hidden; }" : "");
}

/** Whether a box is drawn at all: a part in a closed fold measures nothing. @param {Box} r */
const drawn = (r) => r.width > 0 || r.height > 0;

/** Whether a box lies wholly outside its list's view: scrolled past, above or below. @param {Box} r @param {Box | null} box */
const unseen = (r, box) => !!box && (r.top + r.height <= box.top || r.top >= box.top + box.height);

/**
 * Where each marked part under `root` stands, read in one pass — each list's box once —, and nothing written meanwhile:
 * a read after a part was set moving lays the page out again, so a draw that read as it moved its parts laid the bar out
 * once for each of them (the performance pass of 11-30: 250 layouts at every turn's end in any chat).
 * @param {Element} root @returns {{ places: Map<string, Place>, boxOf: (el: Element) => DOMRect | null }}
 */
function placesUnder(root) {
  /** @type {Map<Element, DOMRect>} */
  const lists = new Map();
  /** The box of the list that scrolls `el`, read once per list. @param {Element} el */
  const boxOf = (el) => {
    const list = el.closest(LISTS);
    if (!list) return null;
    let b = lists.get(list);
    if (!b) lists.set(list, (b = list.getBoundingClientRect()));
    return b;
  };
  /** @type {Map<string, Place>} */
  const places = new Map();
  for (const el of Array.from(root.querySelectorAll("[data-flip]"))) {
    const r = el.getBoundingClientRect();
    if (drawn(r)) places.set(String(el.getAttribute("data-flip")), { r, el, box: boxOf(el), inNow: !!el.closest(".now-slot") });
  }
  return { places, boxOf };
}

/**
 * Where each of the bar's marked parts stands now; nothing where the page cannot move them, or Motion is off.
 * @param {HTMLElement} root @returns {Map<string, Place>}
 */
export function notePlaces(root) {
  if (typeof root.animate !== "function" || motion() === "off") return new Map();
  return placesUnder(root).places;
}

/**
 * Each marked part from where it stood to where it stands: every place read first, then every move set going.
 * @param {HTMLElement} root @param {HTMLElement} layer  the bar's flight layer, over both lists
 * @param {Map<string, Place>} before  `notePlaces` before the draw
 * @param {{ homeOf?: (chain: string) => Element | null }} [o]  `homeOf`: the folded project's head a chat with no row of
 *   its own in the list goes into and comes out of; null where there is none
 */
export function playMoves(root, layer, before, o = {}) {
  const mo = motion();
  if (!before.size || mo === "off" || typeof root.animate !== "function") return;
  const { places: after, boxOf } = placesUnder(root);
  const came = [...after.keys()].filter((k) => !before.has(k));
  const went = [...before.keys()].filter((k) => !after.has(k));
  if (came.length + went.length > MOST) return;
  const base = layer.getBoundingClientRect();
  /**
   * A chat's folded project's head: where it stood before the draw (`from`), read now where the draw had not noted it,
   * and where it stands (`now`). @param {string} key
   */
  const headOf = (key) => {
    const head = key.startsWith("chat:") ? o.homeOf?.(key.slice(5)) || null : null;
    if (!head) return null;
    /** @type {Place} */
    const now = { r: head.getBoundingClientRect(), el: head, box: boxOf(head), inNow: false };
    return { head, from: before.get(String(head.getAttribute("data-flip"))) || now, now };
  };
  // New in Now: a chat out of its folded project rises from the folder's head. Gone from Now: one going home drops into it.
  const rises = new Map(came.filter((k) => after.get(k)?.inNow).map((k) => [k, headOf(k)]));
  const sinks = mo === "full" ? went.filter((k) => before.get(k)?.inNow).map((k) => ({ b: /** @type {Place} */ (before.get(k)), to: headOf(k) })) : [];
  /** @type {Element[]} */
  const bumped = [];
  for (const [k, a] of after) {
    const b = before.get(k);
    if (b) {
      if (b.inNow !== a.inNow) carry(layer, base, mo, b, a, false);
      else slide(b, a, mo);
      continue;
    }
    const from = rises.get(k);
    if (from) {
      carry(layer, base, mo, { ...from.from, el: null }, a, true);
      bumped.push(from.head);
    } else a.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: mo === "full" ? 200 : 120, easing: "ease-out" });
  }
  for (const { b, to } of sinks) {
    if (!to) continue;
    const z = edge(to.now.r, to.now.box) || to.now.r;
    const g = lifted(layer, base, b.el, b.r);
    g.animate([{ transform: "none" }, { transform: `translate(${z.left - b.r.left}px, ${z.top - b.r.top}px) scale(0.6)` }], { duration: FLIGHT_MS, easing: EASE });
    g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FLIGHT_MS, easing: "ease-in", fill: "forwards" }).finished.then(() => g.remove(), () => g.remove());
    setTimeout(() => bump(to.head), FLIGHT_MS * 0.7);
  }
  if (bumped.length) bumpAll(bumped);
}

/**
 * A part that moved within its list, from where it stood: none out of its list's view where it stood and where it
 * stands, where nobody sees it slide. @param {Place} b @param {Place} a @param {string} mo
 */
function slide(b, a, mo) {
  const dx = b.r.left - a.r.left;
  const dy = b.r.top - a.r.top;
  if (mo !== "full" || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) || (unseen(b.r, b.box) && unseen(a.r, a.box))) return;
  a.el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: SLIDE_MS, easing: EASE });
}

/**
 * Where a part scrolled out of its list's view meets it: at the list's edge, inside it, with the way it slips under.
 * Null while the part is in view.
 * @param {Box} r @param {Box & { bottom?: number } | null} box
 * @returns {(Box & { drift: number }) | null}
 */
function edge(r, box) {
  if (!box) return null;
  const mid = r.top + r.height / 2;
  const bottom = box.top + box.height;
  if (mid < box.top) return { left: r.left, top: box.top, width: r.width, height: r.height, drift: -10 };
  if (mid > bottom) return { left: r.left, top: bottom - r.height, width: r.width, height: r.height, drift: 10 };
  return null;
}

/** A lifted copy of a part at a box, on the flight layer. @param {HTMLElement} layer @param {Box} base @param {Element} src @param {Box} r */
function lifted(layer, base, src, r) {
  const g = document.createElement("div");
  g.className = "lb-ghost";
  g.setAttribute("aria-hidden", "true");
  Object.assign(g.style, { left: `${r.left - base.left}px`, top: `${r.top - base.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  const copy = /** @type {Element} */ (src.cloneNode(true));
  for (const x of [copy, ...Array.from(copy.querySelectorAll("[data-flip], [tabindex], [id]"))]) {
    x.removeAttribute("data-flip");
    x.removeAttribute("tabindex");
    x.removeAttribute("id");
  }
  g.append(copy);
  layer.append(g);
  return g;
}

/**
 * A chat carried between Now and its project: picked up where it stood (`from.el`, none when it rises out of a folded
 * head), set down where it lands (`to`, as read before anything moved). Where either end is scrolled out of view the
 * flight meets its list's edge.
 * @param {HTMLElement} layer @param {Box} base @param {string} mo
 * @param {{ r: Box, box: Box | null, el: Element | null }} from @param {Place} to @param {boolean} fromHead
 */
function carry(layer, base, mo, from, to, fromHead) {
  const el = /** @type {HTMLElement} */ (to.el);
  const r = to.r;
  if (mo !== "full") {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
    return;
  }
  const src = edge(from.r, from.box);
  const dst = edge(r, to.box);
  if (src && dst) return; // out of view at both ends: nothing to see
  const a = src || from.r;
  const z = dst || r;
  if (from.el && !src) {
    const out = lifted(layer, base, from.el, from.r);
    out.animate([{ transform: "none" }, { transform: `translate(${z.left - from.r.left}px, ${z.top - from.r.top + (dst ? dst.drift : 0)}px)` }], { duration: FLIGHT_MS, easing: EASE });
    out.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FLIGHT_MS * 0.55, easing: "ease-out", fill: "forwards" }).finished.then(() => out.remove(), () => out.remove());
  }
  const inn = lifted(layer, base, el, z);
  // Out of sight until set down, by its key: whatever row stands there then (a draw may make it anew meanwhile). Hidden
  // in the frame the flight starts in, before that frame is painted, never sooner: a page that draws no frames — the
  // agent's browser, parked where no one looks — never sets a flight down, and the chat that left Now stood nowhere in
  // sight there, gone from Now and hidden under its project (the live look of 10-27). There it stands where it lands.
  // Nor once it is set down: a window hidden as the flight went — minimized, covered — finishes it first when it draws
  // again, and runs that frame after, which hid the row for good (the owner's blank space in a project, 10-30).
  const key = String(el.getAttribute("data-flip"));
  const mine = (landing.get(key) || 0) + 1;
  let down = false;
  if (!dst) {
    requestAnimationFrame(() => {
      if (down) return;
      landing.set(key, mine);
      paintLanding(layer);
    });
  }
  const flight = inn.animate([
    { transform: `translate(${a.left - z.left}px, ${a.top - z.top + (src ? src.drift : 0)}px)${fromHead ? " scale(0.6)" : ""}` },
    { transform: dst ? `translate(0px, ${dst.drift}px)` : "none" },
  ], { duration: FLIGHT_MS, easing: EASE });
  inn.animate(dst ? [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }], { duration: dst ? FLIGHT_MS : FLIGHT_MS * 0.6, easing: "ease-out", fill: "forwards" });
  const end = () => {
    down = true;
    inn.remove();
    // A later flight of the same row owns its landing now.
    if (dst || landing.get(key) !== mine) return;
    landing.delete(key);
    paintLanding(layer);
    const now = layer.parentElement?.querySelector(`[data-flip="${CSS.escape(key)}"]`);
    if (now) ring(now);
  };
  flight.finished.then(end, end);
}

/** A row set down rings once. @param {Element} el */
function ring(el) {
  el.classList.remove("lb-landed");
  void (/** @type {HTMLElement} */ (el).offsetWidth);
  el.classList.add("lb-landed");
  el.addEventListener("animationend", () => el.classList.remove("lb-landed"), { once: true });
}

/**
 * What keeps the bar still under the person's hand. The pointer on the bar holds its moves — a row never jumps away
 * under an aim — until it rests `rest` ms or leaves; a menu the bar opened is the bar's too, though the page draws it
 * outside (the Hunter's find of 10-27: moving into a chat's menu played the moves, and its row flew from under it). A
 * press on its rows, the list's or Now's, holds their redraw until it ends, `press` ms at most: a row drawn anew under a
 * press loses its click, which goes to what the press and the release share (the Hunter's find of 10-27: Now's rows were
 * not held, and its round line moves on often).
 * @param {HTMLElement} host  the bar @param {HTMLElement[]} rows  the parts a press on holds: the list and Now's slots
 * @param {{ rest: number, press: number, onLeave: () => void, onRelease: () => void }} o
 */
export function barHold(host, rows, o) {
  let pointerIn = false;
  let movedAt = 0;
  let pressedAt = 0;
  const moved = () => { movedAt = Date.now(); };
  /** The bar's menus the pointer went into. @type {WeakSet<Element>} */
  const menus = new WeakSet();
  /** The pointer gone from the bar or one of its menus: still on the bar where it went into either. @param {PointerEvent} e */
  const left = (e) => {
    const into = /** @type {Element | null} */ (e.relatedTarget);
    const menu = into?.closest?.(".zc-menu");
    if (menu) {
      if (!menus.has(menu)) {
        menus.add(menu);
        menu.addEventListener("pointermove", moved);
        menu.addEventListener("pointerleave", /** @type {EventListener} */ (left));
      }
      return;
    }
    if (into && host.contains(into)) return;
    pointerIn = false;
    o.onLeave();
  };
  host.addEventListener("pointerenter", () => { pointerIn = true; moved(); });
  host.addEventListener("pointermove", moved);
  host.addEventListener("pointerleave", left);
  for (const el of rows) el.addEventListener("pointerdown", () => { pressedAt = Date.now(); });
  const released = () => {
    if (!pressedAt) return;
    pressedAt = 0;
    o.onRelease();
  };
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, released, true);
  window.addEventListener("blur", released);
  return {
    /** Until when the bar's moves wait: 0 while the pointer is off the bar and its menus. */
    held: () => (pointerIn ? movedAt + o.rest : 0),
    /** Whether a press on its rows holds their redraw. */
    pressing: () => !!pressedAt && Date.now() - pressedAt < o.press,
  };
}

/** A folded project's count ticks as a chat drops in or rises out. @param {Element} head */
function bump(head) {
  bumpAll([head]);
}

/** Batch count bumps so class removals, one layout flush, and class additions never interleave. @param {Element[]} heads */
function bumpAll(heads) {
  /** @type {HTMLElement[]} */
  const counts = [];
  for (const head of heads) {
    const n = /** @type {HTMLElement | null} */ (head.querySelector(".proj-count"));
    if (!n) continue;
    n.classList.remove("lb-bump");
    counts.push(n);
  }
  if (!counts.length) return;
  void counts[0].offsetWidth;
  for (const n of counts) {
    n.classList.add("lb-bump");
    n.addEventListener("animationend", () => n.classList.remove("lb-bump"), { once: true });
  }
}

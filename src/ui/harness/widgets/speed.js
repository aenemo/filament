// @ts-check
// The Speed instrument (HarnessV3-AtHome AH-S1, built with HarnessV3-ACP AC3-5): how fast the model writes. The pill,
// on the strip's right beside what the session costs, is one figure — the model call in flight's speed while it writes,
// as the tray reads it (lib/speed.js), eased between figures — stepped back while the model isn't writing; nothing
// before the first reply this page has seen. The popover gives the same figure large, and how it is measured. Every
// model's turn alike, handed over with the composer's live figures: it never fetches.
import { h } from "../../lib/dom.js";
import { head, hero, note } from "./kit.js";
import { speedNumber, speedWords, PAUSE_MS } from "../lib/speed.js";

/** How it is measured, in words. */
const HOW = `Tokens a second over the time the model call in flight was writing: what it streams, about four characters to a token. A tool running, the agent waiting, or a gap longer than ${PAUSE_MS / 1000} s isn't writing time. The same figure the tray shows.`;

/**
 * @param {import("./registry.js").WidgetContext} ctx
 * @param {import("./frame.js").WidgetIO} [io]
 * @returns {import("./frame.js").WidgetSpec}
 */
export function speedWidget(ctx, io = {}) {
  /** @returns {import("../lib/speed.js").SpeedFigure | null} */
  const figure = () => ctx.live()?.speed || null;
  /** Writing now: the shown chat's turn streams, and its run says figures (lib/speed.js `live`). */
  const writing = () => !!ctx.live()?.streaming && figure()?.live === true;
  /** The running reply between words — a tool running, the agent waiting. */
  const pausing = () => !!ctx.live()?.streaming && !writing() && figure()?.settled === false;
  /** What the pill says: the figure as it is drawn, eased; null before any. */
  const shown = () => figure()?.shown ?? figure()?.steady ?? null;
  /** Where the figure stands, in words. */
  const where = () => (writing() ? "Writing now" : pausing() ? "This reply, between words" : shown() != null ? "As the last reply left it" : "No reply yet");

  /** @type {null | (() => void)} */
  let painter = null;

  /** @param {typeof h} m */
  const panel = (m) => {
    const sub = m("span", {});
    const heroBox = m("div", {});
    painter = () => {
      const r = shown();
      sub.replaceChildren(where());
      heroBox.replaceChildren(hero(m, { value: r != null ? speedNumber(r) : "—", unit: "tok/s", caption: r != null ? "while the model writes" : "Shows as the next reply streams" }));
    };
    painter();
    return m("div", { class: "inst inst-speed" },
      head(m, { icon: "activity", title: "Speed", sub }),
      heroBox,
      note(m, HOW));
  };

  return {
    id: "speed",
    label: "Speed",
    icon: "activity",
    width: 300,
    liveNow: true,
    // The tile on Overview (proposal_ux §4.6, S): the figure the pill says, large, and where it stands.
    tile: (m) => {
      const r = shown();
      return [
        hero(m, { value: r != null ? speedNumber(r) : "—", unit: "tok/s", caption: r != null ? "while the model writes" : "shows as the next reply streams" }),
        r != null ? m("p", { class: "ov-quiet" }, where().toLowerCase()) : null,
      ].filter(Boolean);
    },
    // Nothing to say before a reply has streamed on this page.
    visible: () => shown() != null,
    state: () => {
      const r = shown();
      return r == null ? "" : speedWords(r);
    },
    // While the model isn't writing, the glyph and the figure step back.
    marks: () => ({ still: !writing() }),
    title: () => {
      const r = shown();
      if (r == null) return "Speed: no reply yet";
      const said = `Speed: ${speedWords(r)} while the model writes`;
      return writing() ? `${said} — writing now` : pausing() ? `${said} — it isn't writing this moment` : `${said}, as the last reply left it`;
    },
    panel,
    repaint: () => painter?.(),
  };
}

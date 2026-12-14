// @ts-check
// The Speed instrument (HarnessV3-AtHome AH-S1, built with HarnessV3-ACP AC3-5): how fast the model writes. The pill,
// on the strip's right beside what the session costs, is one figure — the average over the chat's last minute of
// writing (lib/speed.js), eased between measures — muted while the model isn't writing; nothing before the first reply
// this page has seen. The popover gives the same figure large, what the reply wrote and its own average, and how the
// figure is counted. Every model's turn alike, handed over with the composer's live figures: it never fetches.
import { h } from "../../lib/dom.js";
import { head, hero, group, row, note, tok } from "./kit.js";
import { speedNumber, speedWords, PAUSE_MS, STEADY_MS } from "../lib/speed.js";

/** A stretch of time in seconds, to a tenth below ten. @param {number} ms */
const seconds = (ms) => {
  const s = Math.max(0, ms) / 1000;
  return `${s < 10 ? (Math.round(s * 10) / 10).toFixed(1).replace(/\.0$/, "") : Math.round(s)} s`;
};

/** The writing a figure averages over, in words. @param {number} ms */
const spanWords = (ms) => `the last ${ms >= STEADY_MS ? "minute" : seconds(ms)} of writing`;

/**
 * @param {import("./registry.js").WidgetContext} ctx
 * @param {import("./frame.js").WidgetIO} [io]
 * @returns {import("./frame.js").WidgetSpec}
 */
export function speedWidget(ctx, io = {}) {
  /** @returns {import("../lib/speed.js").SpeedFigure | null} */
  const figure = () => ctx.live()?.speed || null;
  /** Writing now: the shown chat's turn streams, and its stream moves (lib/speed.js `live`). */
  const writing = () => !!ctx.live()?.streaming && figure()?.live === true;
  /** The running reply between words — a tool running, the agent waiting. */
  const pausing = () => !!ctx.live()?.streaming && !writing() && figure()?.settled === false;
  /** What the pill says: the chat's figure as it is drawn, eased; null before any. */
  const shown = () => figure()?.shown ?? figure()?.steady ?? null;

  /** @type {null | (() => void)} */
  let painter = null;

  /** @param {typeof h} m */
  const panel = (m) => {
    const sub = m("span", {});
    const heroBox = m("div", {});
    const rows = m("div", {});
    const how = m("div", {});
    painter = () => {
      const f = figure();
      const now = writing();
      const paused = pausing();
      const r = shown();
      sub.replaceChildren(now ? "Writing now" : paused ? "This reply, between words" : r != null ? "As the last reply left it" : "No reply yet");
      heroBox.replaceChildren(hero(m, {
        value: r != null ? speedNumber(r) : "—",
        unit: "tok/s",
        caption: r != null && f ? `Average over ${spanWords(f.overMs)}` : "Shows as the next reply streams",
      }));
      rows.replaceChildren(...(f
        ? [group(m,
            row(m, { label: "Written", sub: now || paused ? "This reply so far" : "The last reply", value: `${tok(f.tokens)} tokens` }),
            f.average != null ? row(m, { label: "Its own average", sub: `Over ${seconds(f.writingMs)} of writing`, value: speedWords(f.average) }) : null)]
        : []));
      const counted = f?.counted
        ? "Each round's own count as its provider gives it, thinking and tool calls included, over the time that round wrote; the round being written is measured on its stream until its count lands."
        : f
          ? "Measured on the words and the calls the stream shows, about four characters to a token: no round has said a count of its own."
          : "Each round's own count where its provider gives one, thinking and tool calls included; else measured on the words and the calls the stream shows, about four characters to a token.";
      how.replaceChildren(note(m, `${counted} Averaged over the last minute of writing, across rounds and replies, so it holds steady. A tool running, the agent waiting, or a gap longer than ${seconds(PAUSE_MS)} isn't writing time.`));
    };
    painter();
    return m("div", { class: "inst inst-speed" },
      head(m, { icon: "activity", title: "Speed", sub }),
      heroBox,
      rows,
      how);
  };

  return {
    id: "speed",
    label: "Speed",
    icon: "activity",
    width: 300,
    liveNow: true,
    // The tile on Overview (proposal_ux §4.6, S): the figure the pill says, large, and what it is.
    tile: (m) => {
      const r = shown();
      const f = figure();
      return [
        hero(m, { value: r != null ? speedNumber(r) : "—", unit: "tok/s", caption: r != null && f ? `average over ${spanWords(f.overMs)}` : "shows as the next reply streams" }),
        f ? m("p", { class: "ov-quiet" }, `${writing() ? "writing now" : pausing() ? "between words" : "the last reply"} · ${tok(f.tokens)} tokens written`) : null,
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
      const f = figure();
      if (r == null || !f) return "Speed: no reply yet";
      const said = `Speed: ${speedWords(r)}, the average over ${spanWords(f.overMs)}`;
      return writing() ? `${said} — the model is writing` : pausing() ? `${said} — it isn't writing this moment` : said;
    },
    panel,
    repaint: () => painter?.(),
  };
}

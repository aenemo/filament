// @ts-check
/** What every summary keeps of the person's own words on how to work: each, word for word (CP-02). */
const RULES_KEPT = "every rule, constraint, preference and correction the user gave on how to work, word for word: a later model keeps to them.";
/** How every summary names the next step: with the person's newest request quoted (CP-03). */
const REQUEST_KEPT = "with that request quoted word for word so the work does not drift from it";

/** Claude Code supplies its own format. Its PreCompact hook adds only these requests. */
export const SUMMARY_KEEPS = `Whatever else the summary holds, it keeps ${RULES_KEPT} Where the user's newest request calls for a next step, the summary names it ${REQUEST_KEPT}.`;

/** Filament's full summaries return just the record a later model needs. */
const sections = [
  "Review the conversation in order. Check the user's requests, decisions, changes, errors and remaining work against the record.",
  "Return only one <summary> block with these nine numbered headings in order.",
  "1. Request and intent: everything the user asked for and what they meant by it, in detail.",
  "2. Key concepts: the technologies, frameworks, conventions and ideas the work rests on.",
  "3. Files and code: each file read, written or changed, why it matters and what changed in it, with the code a later model will need quoted.",
  "4. Errors and fixes: each error met, how it was fixed, and what the user said about it.",
  "5. Problem solving: what was worked out, and what is still being worked out.",
  `6. The user's messages: every message the user wrote, tool results aside, each in a line or two and in order. They show how the request moved. Then ${RULES_KEPT}`,
  "7. Pending tasks: what the user asked for that is not done yet.",
];
const ending = 'Write plainly. A heading with nothing under it says "None."';
export const SUMMARY_SHAPE = [
  ...sections,
  "8. Current work: exactly what was being done just before this point: the files, the code, the last step taken.",
  `9. Next step: the step that follows directly from the current work, if the user's newest request calls for one, ${REQUEST_KEPT}. With nothing left to do, say so.`,
  ending,
].join("\n");

export const HISTORY_SHAPE = [
  ...sections,
  "8. Current work: where the completed turns stopped, including the last files and changes.",
  "9. Next step: only what those completed turns left to do. Exclude the request in progress.",
  ending,
].join("\n");

/**
 * The summary in a writer's reply (AH-D9 a): the `<summary>` block's text, with the `<analysis>` notes before it
 * dropped. A reply without the tags is the summary as it stands. Notes that never end (the reply ran out of room)
 * leave nothing, so the caller falls back as it does for an empty reply. A block opens only at the start of a line;
 * the notes end at the `</analysis>` the summary follows, and the summary at its last `</summary>`. So a summary that
 * quotes the tags (a session working on this code, say) is neither cut short nor emptied.
 * @param {string | null | undefined} text
 */
export function summaryOfReply(text) {
  let s = String(text || "");
  const first = /(?:^|\n)[ \t]*<(analysis|summary)>/i.exec(s);
  if (first?.[1].toLowerCase() === "analysis") {
    const rest = s.slice(first.index);
    const end = /<\/analysis>\s*(?=<summary>)/i.exec(rest) || /<\/analysis>/i.exec(rest);
    s = `${s.slice(0, first.index)}\n${end ? rest.slice(end.index + end[0].length) : ""}`;
  }
  const open = /(?:^|\n)[ \t]*<summary>/i.exec(s);
  if (!open) return s.trim();
  const body = s.slice(open.index + open[0].length);
  const close = body.toLowerCase().lastIndexOf("</summary>");
  return (close >= 0 ? body.slice(0, close) : body).trim();
}

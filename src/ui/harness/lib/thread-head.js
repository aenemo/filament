// @ts-check
// What a thread says of itself (core/threads.js; the owner's design of 12-01, "Left bar, limits and threads", screen 7:
// inside one): its header tags it "Thread" after its name; its brief's card says at its foot how it asks — its mode,
// "same as its lead" while its lead's is the same —, the branch it works on, and that it writes to its lead by letter;
// its box, while nothing runs in it, says the person's words come before the brief. The model it runs on and the account
// it spends are the box's to say, as in any chat: no pill of the header repeats them (the owner's of 12-16: "this
// information is already present in composer"). A chat that is no thread says none of it. DOM-free: the header, the
// brief's card and the box draw them.

/**
 * A thread's own words: its brief's foot — how it asks, its branch ("" where git names none), its letters. A thread on
 * another machine's stand-in says where it runs (`there`: "Runs on Studio", "" for a thread here), its branch the one
 * its work comes back onto here.
 * @typedef {{ asks: string, branch: string, letters: string, there?: string }} ThreadHead
 */

/** A thread's tag in its header, after its name. */
export const THREAD_TAG = "Thread";
/** What a thread's box says while nothing runs in it. */
export const THREAD_HINT = "Write in this thread. What you write counts before the lead's brief.";
/** How a thread reaches its lead, at its brief's foot. */
export const THREAD_LETTERS = "Writes to the lead by letter";

/**
 * What a thread on another machine's stand-in says in its box's bar: where it runs and its state there, and where it is
 * written in — there, and by its lead's agent's letters. @param {{ machine: { name: string }, state: string, why?: string | null }} t
 */
export function standInWords(t) {
  const on = t.machine.name;
  const state =
    t.state === "away"
      ? `; ${on} does not answer now${t.why ? ` (${t.why})` : ""}`
      : t.state === "ended"
        ? `; it is out of reach${t.why ? `: ${t.why}` : ""}`
        : t.state === "asks"
          ? "; it asks you there"
          : t.state === "works"
            ? "; it is at work there"
            : "";
  return `This thread runs on ${on}${state}. Write in it there; its lead's agent writes to it by letter.`;
}

/** Each permission mode (`loop.permissions`) in a word, as a thread's brief's foot names its own. */
const MODE_WORDS = Object.freeze({ "read-only": "Read-only", ask: "Ask", edit: "Edit", auto: "Full access" });

/**
 * A permission mode in a word, as a thread's brief's foot and the card of the threads a turn started name it; "" for
 * a mode not known. @param {string | null | undefined} mode
 */
export const modeWord = (mode) => (mode ? /** @type {Record<string, string>} */ (MODE_WORDS)[mode] || "" : "");

/**
 * How a thread asks, at its brief's foot: its mode in a word, and "same as its lead" where its lead's mode in force is
 * the same ("Edit, same as its lead"); the word alone where its lead's differs or is not known; "" for a mode not known.
 * @param {string | null | undefined} mode  the thread's `loop.permissions` in force @param {string | null | undefined} lead  its lead's
 */
export function threadAsksWords(mode, lead) {
  const word = modeWord(mode);
  return word && mode === lead ? `${word}, same as its lead` : word;
}

/**
 * What a thread says of itself (`ThreadHead`); null for a chat that is no thread (`from`: the chat whose agent started
 * it, labels.js `threadsLinked`).
 * @param {{ from: { id: string } | null, mode?: string | null, lead?: string | null, branch?: string,
 *   there?: { machine: { name: string }, branch: string | null } | null }} x
 *   `mode`: the thread's `loop.permissions` in force; `lead`: its lead's; `branch`: the branch its folder is on;
 *   `there`: a thread on another machine's, by its stand-in (the transcript's `remote`)
 * @returns {ThreadHead | null}
 */
export function threadHeadOf(x) {
  if (!x.from) return null;
  // Its mode is that machine's: its foot says where it runs.
  if (x.there) return { asks: "", branch: String(x.there.branch || ""), letters: THREAD_LETTERS, there: `Runs on ${x.there.machine.name}` };
  return { asks: threadAsksWords(x.mode, x.lead), branch: String(x.branch || ""), letters: THREAD_LETTERS };
}

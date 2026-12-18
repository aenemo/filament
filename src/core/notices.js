// @ts-check
// Filament's own notices — `[Filament: …]` — in words not Filament's: never one of Filament's. Another machine's — a
// report, a field, a Space's line — and another agent's — a letter, a reply, a brief, a report, a result — are kept as
// data, a notice's bracket made a parenthesis, so it opens none where the agent they reach reads them.

/**
 * What a reader does not see, or may break a line at: controls (NEL among them), format characters (a soft hyphen, the
 * zero-width and bidi ones, tags), half a surrogate pair, and what a font draws nothing for (variation selectors, fillers).
 * A notice is read past each of them — never taken out of the words, where a script's joiner or an emoji's needs it
 * (the security re-read of 11-11: one of them after the bracket stepped over the filter).
 */
const UNSEEN = "\\p{C}\\p{Default_Ignorable_Code_Point}";
/** What may stand between a notice's bracket, its name and its colon: spaces and line breaks, and what no reader sees. */
const GAP = `[\\s${UNSEEN}]*`;
/**
 * A notice of this Filament's in words not its own — `[Filament:`, in any case, spaced or not, a full-width
 * bracket or colon too, what no reader sees anywhere in it —, by its bracket.
 */
const NOTICE = new RegExp(`[[［](?=${GAP}${[..."filament"].join(`[${UNSEEN}]*`)}${GAP}[:：])`, "giu");

/** Words not Filament's — another machine's, another agent's — with no notice of Filament's in them. @param {unknown} s */
export const unnoticed = (s) => String(s ?? "").replace(NOTICE, "(");

/** Control characters, which no line of words not Filament's keeps where Filament's own words say them. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u{2028}\u{2029}]/gu;

/**
 * A path not Filament's — one a copy on another machine holds, a file an agent made — where Filament's own words name it:
 * on one line, with no notice of Filament's in it, its brackets kept (`app/[id]/page.tsx`). @param {unknown} s
 */
export const pathWords = (s) => unnoticed(String(s ?? "").replace(CONTROLS, " "));

/** The longest an address is said: one longer is no address anyone types. */
export const ADDRESS_MOST = 4096;

/**
 * An address not Filament's — a path, an id, a URL or URI, a branch, a ref, a model's id, a tool's or skill's name —
 * where Filament's own words name it: whole, as `pathWords` says it, never cut — a cut address names another (the
 * lead's cut-fields rule). Past `most` (ADDRESS_MOST, or the longest of its kind) it is not said, and the words say why.
 * An option, not a second argument, so `list.map(addressWords)` takes no index for it.
 * @param {unknown} s @param {{ most?: number }} [o]
 */
export const addressWords = (s, { most = ADDRESS_MOST } = {}) => {
  const v = pathWords(s);
  return v.length > most ? `(not said: ${v.length.toLocaleString("en-US")} characters, longer than any address)` : v;
};

/**
 * Words not Filament's — a chat's title, a folder another machine names, its error — inside a notice of Filament's own:
 * on one line, every bracket a parenthesis, so none closes the notice nor opens another. @param {unknown} s
 */
export const inNotice = (s) =>
  String(s ?? "")
    .replace(CONTROLS, " ")
    .replace(/[[［]/g, "(")
    .replace(/[\]］]/g, ")");

/** What a notice is read past (`NOTICE`), each taken out as a piece is weighed. */
const GAPS = new RegExp(`[\\s${UNSEEN}]`, "gu");
/** How much of a piece's end, from a bracket on, is held for the next piece while it could still open a notice. */
const HOLD = 64;
/** Whether what follows a bracket could still become a notice's name and colon, with more words to come. @param {string} rest */
const mayOpen = (rest) => {
  const r = rest.replace(GAPS, "").toLowerCase();
  return r.length < 9 && ("filament:".startsWith(r) || "filament：".startsWith(r));
};

/**
 * Another machine's words as they come, piece by piece (a command's output there): each piece with no notice of
 * Filament's in it, one whose bracket ends a piece and whose name begins the next caught as well — the end of a piece
 * that could still open one is held for the next; `end` lets it go. One that could still open a notice and runs past
 * what is held (a bracket, then more spaces or unseen characters than HOLD) goes with its bracket a parenthesis: its
 * name may be the next piece, and nothing of it is kept to read against that.
 */
export function unnoticedStream() {
  let held = "";
  return {
    /** The piece as it may be read now. @param {string} text */
    take(text) {
      const s = held + String(text ?? "");
      const at = Math.max(s.lastIndexOf("["), s.lastIndexOf("［"));
      const open = at >= 0 && mayOpen(s.slice(at + 1));
      held = open && s.length - at <= HOLD ? s.slice(at) : "";
      if (open && !held) return `${unnoticed(s.slice(0, at))}(${s.slice(at + 1)}`;
      return unnoticed(held ? s.slice(0, at) : s);
    },
    /** What it still held, once nothing more comes. */
    end() {
      const s = held;
      held = "";
      return unnoticed(s);
    },
  };
}

// @ts-check
// Syntax highlighting for the harness's code fences: the curated shiki bundle under vendor/shiki (MIT), loaded
// lazily — nothing is fetched until a fence actually closes, so a
// chat without code pays nothing. Closed blocks are highlighted in place; an open fence (still streaming) stays
// plain until it closes; the theme follows the page (github-dark / github-light); a highlighter that fails to load
// leaves the escaped plain text in place — the renderer degrades, it never breaks.
// A fence is coloured once for what it holds (HarnessV4_Worktrees_Plan S2): shiki's HTML is kept by theme, grammar and
// code, and a block drawn again — a chat switched back to, a turn redrawn — takes a pre parsed from it. Kept as words,
// not as elements: a pre holds a node a token, and the cache full was about a million nodes held off the page. shiki is slow (about
// 13 ms for 24 lines), and a switch coloured every fence of the chat again, in one task: half of its half second on
// three short chats. The rest is done in slices of a few milliseconds, the newest fence first (a chat opens on its
// tail), so a chat with many fences never holds the page.
import { prefs } from "../prefs.js";
import { setHtml } from "../../lib/dom.js";

/** @type {Promise<any> | null} */
let hlPromise = null;
const load = () =>
  (hlPromise ??= import("../vendor/shiki/shiki.mjs")
    .then((m) => m.createHighlighterCore({ themes: Object.values(m.THEMES), langs: Object.values(m.LANGS), engine: m.createJavaScriptRegexEngine() }))
    .catch(() => {
      hlPromise = null;
      return null;
    }));

/**
 * shiki's highlighter, the page's one: the fences', the code viewer's and the diffs' (lib/diff-render.js), each grammar
 * and theme loaded once. Null where it cannot load, asked again at the next use.
 */
export const shikiCore = () => load();

/** The aliases the fence labels actually arrive as → the vendored grammar names. */
const ALIAS = {
  js: "javascript", mjs: "javascript", cjs: "javascript", "c++": "cpp", cc: "cpp", cxx: "cpp", "c#": "csharp",
  cs: "csharp", ps1: "powershell", psm1: "powershell", pwsh: "powershell", sh: "bash", zsh: "bash", shell: "bash",
  py: "python", rb: null, golang: "go", rs: "rust", yml: "yaml", htm: "html", xhtml: "html", jsonc: "json",
  md: "markdown", "shell-session": "shellscript", console: "shellscript", ts: "typescript", mts: "typescript",
  jsx: "jsx", tsx: "tsx", "objective-c": null, kt: null, swift: null, php: null, lua: null, scala: null,
};

/** The grammar for a fence label, or null when the label is not something we vendored. @param {string} lang */
export function langOf(lang) {
  const l = String(lang || "").toLowerCase();
  if (!l) return null;
  const mapped = ALIAS[l] !== undefined ? ALIAS[l] : l;
  return mapped && VENDORED.has(mapped) ? mapped : null;
}
const VENDORED = new Set([
  "javascript", "typescript", "jsx", "tsx", "json", "css", "html", "markdown", "bash", "shellscript", "powershell",
  "python", "rust", "go", "java", "c", "cpp", "csharp", "yaml", "sql", "diff", "toml", "ini",
]);

/** The page's current shiki theme name. */
const themeNow = () => (document.documentElement.classList.contains("theme-zai-light") ? "github-light" : "github-dark");

/** How long one slice of colouring runs before the page has its turn, in ms. */
export const SLICE_MS = 12;
/** The coloured fences kept: at most this many, their code and HTML at most this many characters. */
export const KEPT_FENCES = 400;
export const KEPT_CHARS = 12_000_000;

/**
 * Whether a fence stands in a closed fold, out of sight: coloured once the fold opens, not as it is drawn. A long chat's
 * closed cards and thoughts held their fences coloured, a node a token, that nobody had opened. @param {any} el
 */
export function folded(el) {
  for (let n = el?.parentNode; n; n = n.parentNode) if (n.tagName === "DETAILS" && !n.open) return true;
  return false;
}

/**
 * A painter of fences: `load` gives shiki's highlighter (null when it cannot load), `parse` turns its HTML into the
 * page's own pre, a new one each time; `theme` reads the page's theme; `now` and `rest` time the slices (a test's own).
 * DOM-free.
 * @param {{ load: () => Promise<any>, parse: (html: string) => any, theme: () => string, now?: () => number, rest?: () => Promise<unknown> }} io
 */
export function createFencePainter(io) {
  const now = io.now || (() => performance.now());
  const rest = io.rest || (() => new Promise((r) => setTimeout(r, 0)));
  /** shiki's HTML by theme, grammar and code, the one used longest ago first. @type {Map<string, string>} */
  const kept = new Map();
  let chars = 0;
  /** The fence's coloured pre, parsed from shiki's HTML: kept, else made and kept. @param {any} hl @param {string} code @param {string} lang @param {string} theme */
  const shinyOf = (hl, code, lang, theme) => {
    const key = `${theme}\n${lang}\n${code}`;
    const had = kept.get(key);
    const html = had ?? String(hl.codeToHtml(code, { lang, theme }));
    const pre = io.parse(html);
    if (!pre) return null;
    if (had === undefined) chars += key.length + html.length;
    else kept.delete(key);
    kept.set(key, html);
    for (const [k, v] of kept) {
      if (kept.size <= KEPT_FENCES && chars <= KEPT_CHARS) break;
      kept.delete(k);
      chars -= k.length + v.length;
    }
    return pre;
  };
  return {
    kept,
    /**
     * Colour every closed fence under `root` not coloured yet and not in a closed fold (`folded`). Idempotent per block
     * (a `data-hl` stamp with the theme name), so a streaming repaint costs nothing extra; on a theme change everything
     * restamps.
     * @param {any} root
     */
    async paint(root) {
      const targets = Array.from(root?.querySelectorAll?.(".code-block") || []).filter((/** @type {any} */ c) =>
        !c.hasAttribute("data-hl") && !c.hasAttribute("data-open") && c.getAttribute("data-lang") !== "draft" && !folded(c));
      if (!targets.length) return;
      const hl = await io.load();
      if (!hl) return; // the plain escaped text stays — the honest fallback
      let began = now();
      for (const card of targets.reverse()) {
        // Drawn away while a slice before it waited, coloured by another pass, or still streaming: left as it is.
        if (card.isConnected === false || card.hasAttribute("data-hl") || card.hasAttribute("data-open")) continue;
        // Read the theme at each fence, after the load: a theme flip applies its class synchronously while the bundle
        // loads or a slice waits, and a theme captured before it would paint the old palette and stamp it as new.
        const theme = io.theme();
        const pre = card.querySelector("pre.code");
        const code = pre?.querySelector("code");
        const lang = langOf(card.getAttribute("data-lang") || "");
        if (code && lang) {
          try {
            const shiny = shinyOf(hl, code.textContent || "", lang, theme);
            if (shiny) pre.replaceWith(shiny);
          } catch {
            // one attempt per block, even a failed one
          }
        }
        card.setAttribute("data-hl", theme);
        if (now() - began >= SLICE_MS) {
          await rest();
          began = now();
        }
      }
    },
  };
}

/**
 * shiki's HTML as the page's pre — parsed in a template's own inert document, then taken into the page —: the card's own
 * surface, not github's page background. @param {string} html
 */
const pageShiny = (html) => {
  const parsing = document.createElement("template");
  setHtml(parsing, html);
  const shiny = parsing.content.querySelector("pre");
  if (!shiny) return null;
  shiny.removeAttribute("style");
  shiny.classList.add("code");
  return document.adoptNode(shiny);
};
const painter = createFencePainter({ load, parse: pageShiny, theme: themeNow });

/**
 * Highlight every closed, unhighlighted fence under `root`, the newest first, in slices (`createFencePainter`).
 * @param {HTMLElement | Document} root
 */
export function paintFences(root) {
  return painter.paint(root);
}

/** A theme switch restyles every highlighted fence: drop the stamps and repaint what is on screen. */
export function repaintFences() {
  document.querySelectorAll(".code-block[data-hl]").forEach((el) => el.removeAttribute("data-hl"));
  paintFences(document);
}

/**
 * A whole file as a highlighted pre (the code viewer): shiki's own pre with its page background stripped (the
 * pane's surface shows through) and line numbers left to the CSS counter. Null when shiki cannot load or the
 * extension is not vendored — the caller's plain pre stays.
 * @param {string} code @param {string} lang  a fence-style label or a bare file extension
 */
export async function highlightCode(code, lang) {
  const grammar = langOf(lang);
  if (!grammar) return null;
  const hl = await load();
  if (!hl) return null;
  try {
    const html = hl.codeToHtml(String(code), { lang: grammar, theme: themeNow() });
    const pre = new DOMParser().parseFromString(html, "text/html").querySelector("pre");
    if (!pre) return null;
    pre.removeAttribute("style"); // github's page background is not the pane's surface
    pre.classList.add("code-pre", "shiki");
    return pre;
  } catch {
    return null;
  }
}

prefs.onChange((key) => {
  if (key === "theme") repaintFences();
});

// A fold opened shows its fences: coloured now (`folded`). A toggle does not bubble; the document hears it on its way down.
if (typeof document !== "undefined") {
  document.addEventListener("toggle", (e) => {
    const fold = /** @type {any} */ (e.target);
    if (fold?.tagName === "DETAILS" && fold.open) paintFences(fold).catch(() => {});
  }, true);
}

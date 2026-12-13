// @ts-check
// Add a connector (the owner's word of 10-26: "some well know connectors like github, linear … should be easy like
// Claude code to add. Not everyone have url and command to know"; the Designer's of 10-26): the Add connector sheet's
// first step in Library › Plugins & Connectors and a Space's Connectors. The connectors the marketplaces Filament reads list —
// Claude Code's, Codex's, those you added (app/connector-catalogue.js) —, searched by name: those Claude Code has
// installed, then the online services, then those that run on this computer, A–Z in each, or one kind picked; a row
// each with its letter tile, its words, what a person must bring (a value, a program this computer lacks) and what else
// its plugin adds, and Add — the rest, where it connects or what it runs, on its title's hover (the Designer's of
// 10-26). Its head names the place it adds for, For ▾ moving the page to another (Product's redesign of 12-10, 14). Add
// installs its plugin and turns it on for the place; Finish setting up <it> follows, a sheet of its own with a strip of
// where it stands (15, 16) — a token it needs, saved sealed and tested; a sign-in on its site, waited on as the list's
// row follows it; a test of one that runs here. A plugin that brings more than a connector opens its plugin's sheet
// (Add…), which goes on to the same setup once installed. With no marketplace on this computer, one press fetches
// Anthropic's. Its foot leads to the hand-made form and to Import. "Finish setup…" on a row that waits, in any list,
// opens the setup alone for the place its plugin is on. A list with no
// connector yet shows the first visit's block in its place (Product's redesign of 12-10): the services most people start
// with, from the same catalogue, each added as its own Add would, then the other ways in. Built with an
// injected `h`, `api`, dialog, plugin sheet and timer, so it runs on the fake DOM; the pure helpers under it are what
// the tests read the words from.
import { h } from "../../lib/dom.js";
import { api } from "./api.js";
import { ICONS } from "./icons.js";
import { dialog, menu } from "./ui.js";
import { placesFrom } from "./show-for.js";
import { pluginSheet } from "../library/plugin-sheet.js";
import { segStep } from "../widgets/kit.js";

/** @param {unknown} e */
const errText = (e) => String(/** @type {any} */ (e)?.message || e);
/** "A", "A and B", "A, B and C". @param {readonly string[]} xs */
const listWords = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
/** A count with its noun: "a hook", "2 skills". @param {number} n @param {string} one @param {string} many */
const counted = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

/** The search's placeholder, and the sheet's way to the hand-made form. */
export const SEARCH_HINT = "Search by name, like GitHub or Linear";
export const BY_HAND = "Not listed? Set one up by hand…";
/** The sheet's way to Import, beside it. */
export const IMPORT_WAY = "Import from other apps…";
/** With no marketplace on this computer. */
export const NO_LIST = "Filament has no list yet of what you can connect — GitHub, Linear and more.";
export const NO_LIST_QUIET = "Get the list downloads it once from Anthropic's GitHub: the list Claude Code uses. Nothing is connected until you press Add.";
/** The button that downloads it. */
export const GET_LIST = "Get the list";
/** Under a token's field. */
export const SEALED = "Kept on this computer, sealed; agents never see it.";

/**
 * A connector's letter tile (Product's redesign of 12-10), in the list and the catalogue alike: the first letters of its
 * name's first two words where it has two ("staging-db" SD, "GitHub" GH), else its first two letters ("linear" Li).
 * @param {string} name
 */
export function tileLetters(name) {
  const words = String(name || "").replace(/([a-z])([A-Z])/g, "$1 $2").split(/[\s_.-]+/).filter(Boolean);
  if (words.length > 1) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  const w = words[0] || "?";
  return `${w[0].toUpperCase()}${(w[1] || "").toLowerCase()}`;
}

/**
 * A connector's row's tile, in the list and its Details: a plugin's own connector — named as its plugin, as the
 * catalogue and its setup show it by its plugin's title — wears that title ("GitHub" GH, not "github" Gi); any other,
 * its own name. @param {{ name: string, plugin?: string | null, pluginTitle?: string | null }} row
 */
export function connectorTile(row) {
  const plugin = String(row.plugin || "").split("@")[0];
  return tileLetters(row.pluginTitle && plugin && row.name === plugin ? String(row.pluginTitle) : String(row.name));
}

/** A value's title as a line says it: "Personal access token" → "personal access token"; "API key" stays. @param {string} t */
const lowered = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
/** "a personal access token", "an API key". @param {string} t */
const withArticle = (t) => `${/^[aeiou]/i.test(t) && !/^U[A-Z]/.test(t) ? "an" : "a"} ${t}`;

/**
 * Where a connector's servers connect, or what they run. @param {{ servers: { remote: boolean, host: string, runs: string }[] }} row
 */
export function serverWords(row) {
  // A host a value you give makes is said so.
  const remote = row.servers.filter((s) => s.remote).map((s) => s.host || "an address you give");
  const local = row.servers.filter((s) => !s.remote).map((s) => s.runs);
  return [remote.length ? `Connects to ${listWords([...new Set(remote)])}` : "", local.length ? `Runs on this computer: ${local.join("; ")}` : ""].filter(Boolean).join(" · ");
}

/**
 * What a person must bring before it works (the Designer's of 10-26), "" for nothing: a program it runs that this
 * computer lacks, and the values it needs — "Needs a personal access token", "Needs PHP (not found on this computer)
 * and a tfe token", "Needs 3 values".
 * @param {readonly string[]} needs @param {readonly string[]} [programs]  those not found here
 */
export function needWords(needs, programs = []) {
  const values = needs.length > 2 ? [`${needs.length} values`] : needs.map((t) => withArticle(lowered(t)));
  const parts = [...[...new Set(programs)].map((p) => `${p} (not found on this computer)`), ...values];
  return parts.length ? `Needs ${listWords(parts)}` : "";
}

/** What else a plugin adds, each counted: ["2 skills", "a hook"]. @param {{ skills?: number, hooks?: number, commands?: number, agents?: number }} more */
const moreParts = (more) =>
  [
    more.skills ? counted(more.skills, "a skill", "skills") : "",
    more.hooks ? counted(more.hooks, "a hook", "hooks") : "",
    more.commands ? counted(more.commands, "a command", "commands") : "",
    more.agents ? counted(more.agents, "an agent", "agents") : "",
  ].filter(Boolean);

/** What else its plugin adds: "also adds 2 skills and a hook". @param {{ skills: number, hooks: number, commands: number, agents: number }} more */
export function moreWords(more) {
  const parts = moreParts(more);
  return parts.length ? `also adds ${listWords(parts)}` : "";
}

/** Whether its plugin brings more than its connector. @param {{ more: { skills: number, hooks: number, commands: number, agents: number } }} row */
export const bringsMore = (row) => !!(row.more.skills || row.more.hooks || row.more.commands || row.more.agents);

/**
 * A row's line under its words: only what a person must bring, else nothing — no command, host or marketplace, which
 * nobody who knows no commands can act on (the Designer's of 10-26).
 * @param {any} row
 */
export function rowWords(row) {
  const servers = (row.servers || []).filter((/** @type {any} */ s) => s.enabled !== false);
  const needs = needWords(row.needs || [], servers.filter((/** @type {any} */ s) => s.missing && s.program && !s.readiness).map((/** @type {any} */ s) => s.program));
  const reasons = servers.map((/** @type {any} */ s) => s.readiness?.words);
  return [...new Set([needs, ...reasons].filter(Boolean))].join(" · ");
}

/**
 * What its title's hover says, for those who want it: where it connects or what it runs, what else it adds, and its
 * marketplace where it is not Claude Code's.
 * @param {any} row
 */
export function detailWords(row) {
  const from = row.marketFrom === "codex" ? "from Codex's marketplace" : row.marketFrom === "added" ? `from ${row.market}` : "";
  return [serverWords(row), moreWords(row.more), from].filter(Boolean).join(" · ");
}

/** Whether every server of it connects over the web: an online service, not a tool that runs here. @param {any} row */
export const isOnline = (row) => (row.servers || []).length > 0 && row.servers.every((/** @type {any} */ s) => s.remote);

/** The groups before typing (the Designer's of 10-26). */
export const GROUPS = { mine: "Already in Claude Code", online: "Online services", local: "On this computer" };

/** The count line: "52 connectors from Claude Code's marketplace · 4 from Codex's". @param {{ claude: number, codex: number, added: number }} c */
export function countWords(c) {
  const parts = [];
  const noun = (/** @type {number} */ n) => `${n} connector${n === 1 ? "" : "s"}`;
  if (c.claude) parts.push(`${noun(c.claude)} from Claude Code's marketplace`);
  if (c.codex) parts.push(parts.length ? `${c.codex} from Codex's` : `${noun(c.codex)} from Codex's marketplace`);
  if (c.added) parts.push(parts.length ? `${c.added} from marketplaces you added` : `${noun(c.added)} from marketplaces you added`);
  return parts.join(" · ");
}

/**
 * While plugins are still read from their repositories, how far it has got, beside a spinner (where from is no help
 * then: the Designer's of 10-26; the owner's of 10-31: "there is no feedback or loading indicator").
 * @param {number} reading @param {number} readable  those read from a repository, the ones still read among them
 */
export const readingWords = (reading, readable) => `Reading plugins: ${Math.max(0, readable - reading)} of ${readable} done — more connectors appear as they're read.`;

/** A search that finds nothing yet while plugins are still read: never said as none (the owner's of 10-31: "users might end up mistaking that connector doesn't exist"). @param {string} q */
export const notYetWords = (q) => `Nothing is named like "${q}" yet — it may still turn up as the plugins are read.`;

/** A plugin the search names whose connectors are not known yet: being read, or one that could not be (its reason on hover). */
export const LATER = { reading: "Checking…", failed: "Couldn't be read" };

/** Where a place's chats are, in a line's words: "all chats", or the project's name, or "this chat". @param {string} place @param {string} label */
const placeWords = (place, label) => (place === "all" ? "all chats" : label);
/** When a place's chats have what was added, as a sheet's line says it. @param {string} place */
const reachOf = (place) => (place === "all" ? "each chat has it from its next message" : "each chat in it has it from its next message");
/** A place's key as a list names it. @param {string} place */
const layerOf = (place) => (place === "all" ? "global" : place.startsWith("project:") ? "project" : "session");

/** The value or values a setup still needs, in a line's words. @param {{ title: string }[]} needs */
const valuesName = (needs) => (needs.length === 1 ? lowered(needs[0].title) : `${needs.length} values`);

/**
 * The setup sheet's words for each step (Product's redesign of 12-10, 15 and 16): a token or values it needs, a
 * sign-in — asked, waited on, signed in and tested —, a test over the web, or one that runs here; `connected` says
 * where it works.
 * @param {{ title: string, servers: { remote: boolean, host: string, runs: string, readiness?: { words: string } }[], needs: any[] }} s @param {string} where  "all chats", a project's name
 * @param {"token" | "sign-in" | "waiting" | "testing" | "signed" | "connecting" | "connected" | "local"} step @param {number} [tools]  the tools a test found
 */
export function setupWords(s, where, step, tools = 0) {
  const host = s.servers.find((x) => x.remote)?.host || "its site";
  if (step === "token") return `${s.title} needs your ${valuesName(s.needs)} before it works.`;
  if (step === "sign-in") return `Sign in on ${host} so its tools can reach your account. Filament signs in once, for every chat that has ${s.title}.`;
  if (step === "waiting") return `Waiting for you on ${host}…`;
  if (step === "testing") return `Signed in on ${host}: testing…`;
  if (step === "signed") return `Signed in on ${host} · ${tools} tool${tools === 1 ? "" : "s"}. Tested just now.`;
  if (step === "connecting") return `Connecting to ${host}…`;
  if (step === "local") return s.servers[0]?.readiness?.words || `${s.title} runs on this computer when a chat uses it. Test starts it, as a chat would, then stops it.`;
  return `${s.title} works in ${where === "all chats" ? "every chat" : `every chat in ${where}`} from its next message.`;
}

/** Under a sign-in's step: what to do from another computer. */
export const ELSEWHERE_HINT = "Using Filament from another computer? Its page sends the browser back to the computer Filament runs on: sign in there, or paste the address the browser lands on.";

/** The strip's middle step for what a setup still needs: "Your token", "Its workspace", "Its values". @param {{ needs: { title: string, sensitive?: boolean }[] }} s */
export const needsStep = (s) => (s.needs.length !== 1 ? "Its values" : s.needs[0].sensitive ? "Your token" : `Its ${lowered(s.needs[0].title)}`);

/** A test's answer in the sheet's words: "Connected · 41 tools: 18 only read". @param {any} r */
export function testedWords(r) {
  if (!r.ok) return String(r.words || "It did not answer");
  const tools = r.tools || [];
  const reading = tools.filter((/** @type {any} */ t) => t.readOnly).length;
  return `Connected · ${tools.length} tool${tools.length === 1 ? "" : "s"}${reading ? `: ${reading} only read` : ""}`;
}

/**
 * A catalogue row's line under its words (Product's redesign of 12-10, 14): what a person must bring, and what else its
 * plugin adds, which its sheet shows before anything is kept; "" for neither.
 * @param {any} row
 */
export function metaWords(row) {
  const said = [rowWords(row), bringsMore(row) ? `comes with ${listWords(moreParts(row.more))}: you'll see everything it adds first` : ""].filter(Boolean).join(" · ");
  return said ? `${said[0].toUpperCase()}${said.slice(1)}` : "";
}

/** The catalogue's kinds, as its filter names them, in its order. */
export const KINDS = /** @type {const} */ ([["all", "All"], ["online", "Online services"], ["local", "On this computer"], ["mine", "Already in Claude Code"]]);

/**
 * A row's kind, as the catalogue groups them: one Claude Code has installed, else an online service, else one that runs
 * on this computer.
 * @param {any} row @returns {"mine" | "online" | "local"}
 */
export const kindOf = (row) => ((row.installedIn || []).includes("Claude Code") ? "mine" : isOnline(row) ? "online" : "local");

/**
 * The sheet, open: the catalogue, or with `finish` a plugin's setup alone, for a plugin added before.
 * @param {{ scope: string, at: string, label: string, place?: string, onToast?: (msg: string, kind?: string) => void, onManual: () => void, onImport?: () => void,
 *   rows: () => any[], refresh: () => Promise<void>, signIn: (row: any, client?: { clientId?: string, clientSecret?: string }, tests?: () => boolean) => Promise<void>,
 *   backAt?: () => string, open?: (url: string) => void, cancelSignIn?: (row: any) => Promise<void>,
 *   openAgain?: (row: any) => void, paste?: (row: any) => void, watch?: (fn: (rows: any[]) => void) => () => void, finish?: string, finishTitle?: string, server?: string,
 *   start?: any, q?: string, movePlace?: (scope: string, q: string) => void, setUp?: (place: string, plugin: string, title: string) => void }} o
 *   `scope`: `all`, `project:<id>` — or, finishing, the chat its plugin is on for —; `at`: `global`, `project` or
 *   `session`; `label`: the place's name in a line ("" for the setup's own), and `place` as the header names it ("All
 *   chats"); `rows`, `signIn`, `cancelSignIn`, `openAgain`, `paste`, `watch`: the list's rows and its sign-in — it
 *   opens the server's page and follows it, with the client made on its site where one is given, and throws back every
 *   refusal for the setup to say; a setup draws its waiting from the row each time the list draws, and once signed in
 *   tests it itself while `tests` says so, the list's own test standing aside; `backAt`: the
 *   address a sign-in's page sends the browser back to, which such a client is made with; `open`: a page opened;
 *   `finish`: a plugin's id, and its name; `start`: a catalogue row already picked (a suggested service's Add on the
 *   first visit), added at once as its own Add would — the list read behind it, where a refusal leaves the sheet; `q`:
 *   the search it opens on; `movePlace`: For ▾, another place picked — the page moves there and opens the catalogue
 *   again, with the search typed so far (none: the place is the sheet's alone); `setUp`: a plugin installed by Add…
 *   goes on to its setup there (the page's way), else to this sheet's own setup
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, dialog?: typeof dialog, menu?: typeof menu, pluginSheet?: typeof pluginSheet,
 *   later?: (fn: () => void, ms: number) => any }} [io]
 */
export function openConnectorPick(o, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const openDialog = io.dialog || dialog;
  const openMenu = io.menu || menu;
  const openPluginSheet = io.pluginSheet || pluginSheet;
  const later = io.later || ((fn, ms) => setTimeout(fn, ms));
  const toast = o.onToast || (() => {});
  /** The place in a line's words. */
  const where = placeWords(o.scope, o.label);
  /** A small button; `extra.writes`: it changes what Filament keeps or starts a server, so a view-only device's page offers it not. */
  const btn = (/** @type {string} */ label, /** @type {string} */ variant, /** @type {() => void} */ onClick, /** @type {Record<string, any>} */ extra = {}) =>
    m("button", { class: `zc-btn zc-btn-v-${variant} zc-btn-s-sm${extra.class ? ` ${extra.class}` : ""}`, type: "button", onclick: onClick, ...(extra.writes ? { "data-writes": "" } : {}), ...(extra.disabled ? { disabled: "" } : {}), ...(extra.label ? { "aria-label": extra.label } : {}), ...(extra.title ? { title: extra.title } : {}) },
      m("span", { class: "zc-btn-label" }, label));
  const lead = (/** @type {string} */ text) => m("p", { class: "cpick-lead" }, text);
  const footOf = (/** @type {any[]} */ ...buttons) => m("div", { class: "mcps-sheet-foot" }, ...buttons);
  /** A sheet's note: what a test found, a wait, a refusal. @param {"ok" | "wait" | "bad"} tone @param {any[]} kids */
  const note = (tone, ...kids) => m("div", { class: `cpick-note is-${tone}`, role: "status" }, ...kids);

  // ---- the second step, a sheet of its own: what it still needs ---------------------------------------------------

  /**
   * Finish setting up <it> (Product's redesign of 12-10, 15 and 16): a strip of where it stands — Added, what it still
   * needs, Tested —, then a token or values it needs, saved sealed and tested; a sign-in on its site, waited on as the
   * list's row follows it; one over the web, tested at once; one that runs here, tested on a press.
   * @param {any} s  the setup: its plugin, title, place, servers and the values it still needs
   */
  function setupSheet(s) {
    const place = String(s.place || o.scope);
    /** @param {string} name */
    const testOf = (name) => call("/mcp-servers/test", { method: "POST", body: { scope: place, server: { name, plugin: true, owner: s.plugin, ifOn: true } } });
    const at = placeWords(place, String(s.label || o.label || place));
    const body = m("div", { class: "mcps-sheet cpick-setup" });
    const d = openDialog({ title: `Finish setting up ${s.title}`, description: `Added for ${at} · ${reachOf(place)}`, glyph: m("span", { class: "mcps-letter", "aria-hidden": "true" }, tileLetters(String(s.title))), body });
    const open = () => body.isConnected !== false;
    const remote = s.servers.find((/** @type {any} */ x) => x.remote) || null;
    const host = remote?.host || "its site";
    const strip = m("div", { class: "cpick-steps", role: "list", "aria-label": "Where it stands" });
    /** The strip: each step done, the one it is on, those to come. @param {string[]} names @param {number} step */
    const steps = (names, step) =>
      strip.replaceChildren(...names.flatMap((n, i) => [
        ...(i ? [m("span", { class: "cpick-steps-sep", "aria-hidden": "true" }, "›")] : []),
        m("span", { class: i < step ? "is-done" : i === step ? "is-now" : "", role: "listitem" },
          ...(i < step ? [m("span", { class: "cpick-steps-ic", "aria-hidden": "true", html: ICONS.check }), n] : [`${i + 1}. ${n}`])),
      ]));
    /** What a test found, in its note. @param {any} r */
    const found = (r) => (r.ok ? note("ok", m("b", {}, testedWords(r)), `. ${setupWords(s, at, "connected")}`) : note("bad", testedWords(r)));

    /** @param {string[]} names */
    function tokenStep(names) {
      steps(names, 1);
      const error = m("p", { class: "mcps-error", role: "alert" });
      const fields = s.needs.map((/** @type {any} */ a) => {
        const input = /** @type {HTMLInputElement} */ (m("input", { class: "zc-input mcps-input", type: a.sensitive ? "password" : "text", spellcheck: "false", autocomplete: "off", "aria-label": a.title, "data-key": a.key }));
        return { a, input, el: m("div", { class: "mcps-field" }, m("span", { class: "mcps-k" }, a.title, m("span", { class: "cpick-req", "aria-hidden": "true" }, " *")),
          m("div", { class: "mcps-v" }, input, m("span", { class: "mcps-hint mcps-mono" }, a.key), a.description ? m("span", { class: "mcps-hint" }, a.description) : null, a.sensitive ? m("span", { class: "mcps-hint" }, SEALED) : null)) };
      });
      const status = m("div", { class: "cpick-status" });
      const save = btn("Save and test", "default", () => void send(), { writes: true });
      const foot = footOf(btn("Later", "outline", () => d.close()), save);
      body.replaceChildren(strip, lead(setupWords(s, at, "token")), m("div", { class: "mcps-fields" }, ...fields.map((f) => f.el)), error, status, foot);
      fields[0]?.input.focus?.();
      async function send() {
        const values = Object.fromEntries(fields.map((f) => [f.a.key, String(f.input.value || "").trim()]).filter(([, v]) => v));
        const missing = fields.filter((f) => !values[f.a.key]).map((f) => f.a.title);
        if (missing.length) return void error.replaceChildren(`Give ${listWords(missing.map(lowered))}`);
        error.replaceChildren("");
        save.setAttribute("disabled", "");
        try {
          // What the place keeps already stays: a secret comes back as the placeholder, which keeps it.
          const kept = await call(`/plugins/installed/${encodeURIComponent(s.plugin)}/values?place=${encodeURIComponent(place)}`);
          await call(`/plugins/installed/${encodeURIComponent(s.plugin)}/values`, { method: "POST", body: { place, values: { ...(kept.values || {}), ...values } } });
          await o.refresh();
          status.replaceChildren(note("wait", "Testing…"));
          const r = await testOf(s.servers[0].name);
          if (!r.ok && r.signIn) return signInStep(["Added", names[1], "Sign in", "Tested"], 2);
          steps(names, r.ok ? names.length : 2);
          status.replaceChildren(found(r));
          await o.refresh();
          foot.replaceChildren(...(r.ok ? [btn("Done", "default", () => d.close())] : [btn("Later", "outline", () => d.close()), save]));
        } catch (e) {
          error.replaceChildren(errText(e));
        } finally {
          save.removeAttribute("disabled");
        }
      }
    }

    /** Over the web: tested at once — connected, or its site asks you to sign in. */
    async function webStep() {
      const names = ["Added", "Tested"];
      steps(names, 1);
      body.replaceChildren(strip, note("wait", setupWords(s, at, "connecting")));
      /** @type {any} */
      let r;
      try {
        r = await testOf(/** @type {any} */ (remote).name);
      } catch (e) {
        r = { ok: false, words: errText(e) };
      }
      if (!open()) return;
      await o.refresh();
      if (!r.ok && r.signIn) return signInStep(["Added", "Sign in", "Tested"], 1);
      steps(names, r.ok ? 2 : 1);
      body.replaceChildren(strip, found(r), footOf(...(r.ok ? [] : [btn("Test again", "outline", () => void webStep(), { writes: true })]), btn("Done", "default", () => d.close())));
    }

    /**
     * Its site asks for a sign-in (the Designer's of 10-26, option B): its own press — a page opened by a press is not
     * blocked — handed to the list's row, which opens the page and follows it; the sheet waits, drawn from that row
     * each time the list draws — waiting with Open the page again, Paste the address… and Cancel, then signed in and
     * testing, then its tools — so one toast says it and nothing follows it twice. Cancel ends the sign-in and asks
     * again; × leaves it waiting on its row. Under Sign in, an app made on its site, folded (16): Sign in takes its
     * client once its ID is given, and a refusal opens the fold by itself, saying it — as a row refused before does.
     * @param {string[]} names @param {number} step  the sign-in's place on the strip
     */
    function signInStep(names, step) {
      const server = remote || s.servers[0];
      let stop = () => {};
      let pressed = false;
      let waited = false;
      /** Signed in, the server is tested here (`testHere`): the list's own test after the sign-in stands aside. */
      let testing = false;
      const hint = () => m("p", { class: "mcps-hint cpick-hint" }, ELSEWHERE_HINT);
      const finishLater = () => footOf(btn("Finish later", "outline", () => d.close()));
      const error = m("p", { class: "mcps-error", role: "alert" });
      const go = btn(`Sign in on ${host}`, "default", () => void signIn(), { class: "cpick-go", writes: true });
      const own = ownClient(String(s.title), host);
      const ask = () => {
        stop();
        pressed = false;
        waited = false;
        steps(names, step);
        const kept = rowNow()?.signIn;
        if (kept?.state === "refused") own.refused({ answer: String(kept.why || ""), docs: String(kept.docs || "") });
        body.replaceChildren(strip, lead(setupWords(s, at, "sign-in")), m("div", { class: "cpick-acts" }, go), error, own.el, hint(), finishLater());
      };
      const rowNow = () => o.rows().find((r) => r.name === server.name) || null;
      /** @param {any} row */
      function draw(row) {
        if (!open()) return stop();
        if (!row || !pressed) return;
        const st = row.signIn?.state;
        if (st === "waiting") {
          waited = true;
          body.replaceChildren(strip,
            note("wait", m("b", {}, setupWords(s, at, "waiting")), m("span", {}, " Its page opened in your browser. This waits until you finish there, or you cancel.")),
            m("div", { class: "cpick-acts" },
              btn("Open the page again", "outline", () => o.openAgain?.(row)),
              ...(o.paste ? [btn("Paste the address…", "outline", () => o.paste?.(row), { title: "Where the browser could not come back to Filament", writes: true })] : []),
              btn("Cancel", "ghost", () => void (async () => { await o.cancelSignIn?.(row); ask(); })(), { writes: true })),
            hint(), finishLater());
          return;
        }
        if (st === "in") return void testHere();
        // Ended, refused or cancelled on its page: asked again.
        if (waited) ask();
      }
      /**
       * Signed in: tested here, and said from its own answer (the review of 12-10: the row's test after the sign-in, told
       * apart by the page's clock against Filament's, never came where the two differ, nor where no test followed).
       */
      async function testHere() {
        stop();
        testing = true;
        body.replaceChildren(strip, note("wait", setupWords(s, at, "testing")), footOf(btn("Done", "default", () => d.close())));
        /** @type {any} */
        let t;
        try {
          t = await testOf(server.name);
        } catch (e) {
          t = { ok: false, words: errText(e) };
        }
        await o.refresh();
        if (!open()) return;
        steps(names, t.ok ? names.length : step + 1);
        body.replaceChildren(strip,
          t.ok
            ? note("ok", m("b", {}, setupWords(s, at, "signed", (t.tools || []).length)), ` ${setupWords(s, at, "connected")}`)
            : note("bad", m("b", {}, `Signed in on ${host}`), `: ${String(t.words || "it did not answer")}`),
          footOf(btn("Done", "default", () => d.close())));
      }
      async function signIn() {
        const row = rowNow();
        if (!row) return void toast(`${server.name} is not in the list yet: press Sign in on its row`, "err");
        const client = own.client();
        if (client === null) return void error.replaceChildren("Give the client ID its site showed");
        error.replaceChildren();
        go.setAttribute("disabled", "");
        pressed = true;
        // A sign-in pressed again — one from a page elsewhere, whose sheet closed with nothing started — watches once.
        stop();
        stop = o.watch ? o.watch((rows) => draw(rows.find((r) => r.name === server.name))) : () => {};
        try {
          await o.signIn(row, client, () => testing);
        } catch (e) {
          stop();
          stop = () => {};
          pressed = false;
          const said = /** @type {any} */ (e)?.body;
          if (said?.needsClient) own.refused({ ...(said.turnedDown ? { answer: String(said.turnedDown.said || `HTTP ${said.turnedDown.status}`) } : {}), docs: String(said.docs || "") });
          else error.replaceChildren(errText(e));
          return;
        } finally {
          go.removeAttribute("disabled");
        }
        draw(rowNow());
      }
      ask();
    }

    /**
     * An app made on the service's site (Product's redesign of 12-10, 16), folded under a sign-in for a service that lets
     * no app sign in by itself: the address the browser comes back to, which the app is made with, and its client ID and
     * secret. A refusal opens it by itself: one turned down with what the service answered and its guide (`answer`,
     * `docs`), one that lets no app register with what to do.
     * @param {string} who  the service, as the setup names it @param {string} site  its host
     */
    function ownClient(who, site) {
      const field = (/** @type {Record<string, any>} */ attrs) => m("input", { class: "zc-input mcps-input mcps-mono", type: "text", spellcheck: "false", autocomplete: "off", ...attrs });
      const back = String(o.backAt?.() || "");
      const id = /** @type {HTMLInputElement} */ (field({ placeholder: "from the app's page", "aria-label": "Client ID" }));
      const secret = /** @type {HTMLInputElement} */ (field({ type: "password", placeholder: "only where it gave one", "aria-label": "Client secret" }));
      const said = m("div", { class: "cpick-said" });
      const quiet = m("p", { class: "mcps-hint" }, "When the service refuses Filament, this opens by itself, with what it said and a link to its guide.");
      const row = (/** @type {string} */ k, /** @type {any[]} */ ...v) => m("div", { class: "mcps-field" }, m("span", { class: "mcps-k" }, k), m("div", { class: "mcps-v" }, ...v));
      const el = m("details", { class: "mcps-fold cpick-own" },
        m("summary", {}, `${site} lets no app sign in by itself? Use an app you made there`),
        said,
        m("div", { class: "mcps-fields" },
          back ? row("Return address", field({ readonly: "", value: back, "aria-label": "Return address" }), m("span", { class: "mcps-hint" }, `Give it to the app you make on ${site}'s site.`)) : null,
          row("Client ID", id),
          row("Client secret", secret, m("span", { class: "mcps-hint cpick-sealed" }, m("span", { class: "cpick-sealed-ic", "aria-hidden": "true", html: ICONS.lock }), "Kept sealed with the sign-in, never shown again."))),
        quiet);
      return {
        el,
        /** The client to sign in with: none where no ID is given, null for a secret with no ID. @returns {{ clientId?: string, clientSecret?: string } | null} */
        client() {
          const clientId = String(id.value || "").trim();
          const clientSecret = String(secret.value || "").trim();
          if (!clientId) return clientSecret ? null : {};
          return { clientId, ...(clientSecret ? { clientSecret } : {}) };
        },
        /** A refusal, said at the fold's top, the fold opened on it. @param {{ answer?: string, docs?: string }} r */
        refused(r) {
          said.replaceChildren(r.answer !== undefined
            ? note("bad", m("b", {}, `${who} may let only apps it has approved sign in.`), r.answer ? ` ${who} answered: “${r.answer}”` : null,
              ...(r.docs && o.open ? [m("div", { class: "cpick-acts" }, btn(`Open ${who}'s guide`, "outline", () => o.open?.(String(r.docs))))] : []))
            : note("wait", `${site} lets no app register itself. Make an app on its site (an OAuth app) with this return address, then give its client ID.`));
          quiet.setAttribute("hidden", "");
          el.setAttribute("open", "");
          id.focus?.();
        },
      };
    }

    /** It runs on this computer: Test when you like. */
    function localStep() {
      const names = ["Added", "Tested"];
      steps(names, 1);
      const status = m("div", { class: "cpick-status" });
      const test = btn("Test", "outline", () => void run(), { writes: true });
      body.replaceChildren(strip, lead(setupWords(s, at, "local")), status, footOf(test, btn("Done", "default", () => d.close())));
      async function run() {
        test.setAttribute("disabled", "");
        status.replaceChildren(note("wait", "Starting it…"));
        try {
          const r = await testOf(s.servers[0].name);
          steps(names, r.ok ? 2 : 1);
          status.replaceChildren(found(r));
          await o.refresh();
        } catch (e) {
          status.replaceChildren(note("bad", errText(e)));
        } finally {
          test.removeAttribute("disabled");
        }
      }
    }

    if (!s.on || !s.servers.length) {
      body.replaceChildren(lead("No connector is on here. Use Where in Connectors to turn one on."), footOf(btn("Done", "default", () => d.close())));
    } else if (s.needs?.length) tokenStep(["Added", needsStep(s), "Tested"]);
    else if (remote) void webStep();
    else localStep();
    return d;
  }

  if (o.finish) {
    // What it still needs is read first: its sheet opens on it.
    const target = o.server ? `&server=${encodeURIComponent(o.server)}` : "";
    void call(`/plugins/connectors/setup?id=${encodeURIComponent(o.finish)}&place=${encodeURIComponent(o.scope)}${target}`).then(setupSheet, (e) => toast(errText(e), "err"));
    return null;
  }

  // ---- the first step: the catalogue ------------------------------------------------------------------------------

  // For ▾ (Product's redesign of 12-10, 14): the place it adds for, in the sheet's own head.
  const placeName = o.place || (o.scope === "all" ? "All chats" : o.label);
  const lens = o.movePlace
    ? m("button", { class: "lib-lens-btn", type: "button", "aria-haspopup": "menu", title: "Where it is added: that place's chats have it", onclick: () => void pickPlace() },
      m("span", { class: "lib-lens-ic", "aria-hidden": "true", html: ICONS.mapPin }), placeName, m("span", { class: "lib-lens-chev", "aria-hidden": "true", html: ICONS.chevronDown }))
    : m("b", { class: "cpick-place" }, placeName);
  const search = /** @type {HTMLInputElement} */ (m("input", { class: "zc-input cpick-search", type: "search", spellcheck: "false", autocomplete: "off", placeholder: SEARCH_HINT, "aria-label": "Search connectors" }));
  if (o.q) search.value = o.q;
  /** The kind the list shows. @type {string} */
  let kind = "all";
  /** The kind filter's buttons as drawn last, in its order: the arrow keys step through them. @type {Map<string, any>} */
  const kindBtns = new Map();
  // One choice of several: a radio group, one stop for Tab, the arrow keys moving the choice and the focus with it.
  const kinds = m("div", { class: "set-seg cpick-kinds", role: "radiogroup", "aria-label": "Show", onkeydown: (/** @type {KeyboardEvent} */ e) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step || !kindBtns.size) return;
    e.preventDefault();
    kind = segStep([...kindBtns.keys()].map((id) => ({ id })), kind, step);
    paint();
    kindBtns.get(kind)?.focus?.();
  } });
  const count = m("span", { class: "mcps-hint cpick-count" });
  // How far the reading has got, in the foot while plugins are still read: one spinner that keeps turning as its words
  // change with each read (the owner's of 10-31).
  const progressWords = m("span", { class: "cpick-progress-words" });
  const progress = m("span", { class: "mcps-hint cpick-progress", hidden: "" }, m("span", { class: "tk-spin", "aria-hidden": "true", html: ICONS.loader }), progressWords);
  const list = m("div", { class: "cpick-list" }, m("p", { class: "mcps-quiet" }, "Reading the marketplaces…"));
  const way = (/** @type {string} */ words, /** @type {() => void} */ go) => m("button", { class: "cpick-hand", type: "button", onclick: () => { d.close(); go(); } }, words);
  const body = m("div", { class: "mcps-sheet cpick" }, search, kinds, list,
    m("div", { class: "mcps-sheet-foot cpick-foot" },
      m("span", { class: "cpick-say" }, progress, count),
      m("span", { class: "cpick-ways", "data-writes": "" }, way(BY_HAND, o.onManual), ...(o.onImport ? [m("span", { class: "cpick-dot", "aria-hidden": "true" }, "·"), way(IMPORT_WAY, o.onImport)] : [])),
      btn("Cancel", "outline", () => d.close())));
  const d = openDialog({
    title: "Add a connector",
    description: "Pick a service and your agents can use it from their next message.",
    glyph: m("span", { class: "mcps-tile", "aria-hidden": "true", html: ICONS.plug }),
    aside: m("span", { class: "cpick-for" }, "For", lens),
    body,
    wide: true,
  });
  const open = () => body.isConnected !== false;
  search.focus?.();
  /** @type {any} */
  let got = null;
  /** The rows being added now, by their marketplace and name. */
  const adding = new Set();
  /** @type {any} */
  let typing = null;
  let asked = 0;
  /** Each row's element by its marketplace and name, kept while its words and state stand. @type {Map<string, { sig: string, el: any }>} */
  const rowEls = new Map();
  /** What the list drew last: a read that finds the same leaves it be; the same for the kind filter. */
  let drawn = "";
  let kindsDrawn = "";

  /** For ▾'s menu: All chats, your Spaces, the projects; another picked closes this, and the page moves there. */
  async function pickPlace() {
    /** @type {ReturnType<typeof placesFrom>} */
    let places;
    try {
      const [r, own] = await Promise.all([call("/memory/projects"), call("/spaces/own").catch(() => null)]);
      places = placesFrom(r, own);
    } catch (e) {
      return void toast(errText(e), "err");
    }
    const go = (/** @type {string} */ scope) => {
      if (scope === o.scope) return;
      d.close();
      o.movePlace?.(scope, String(search.value || "").trim());
    };
    const item = (/** @type {string} */ scope, /** @type {string} */ label, /** @type {string} */ words) => ({ type: "radio", label, note: words, checked: scope === o.scope, onClick: () => go(scope) });
    const spaceName = (/** @type {string | undefined} */ id) => places.spaces.find((x) => x.id === id)?.name || "";
    openMenu([
      { type: "label", label: "Add it for" },
      item("all", "All chats", "every chat"),
      ...(places.spaces.length ? [{ type: "separator" }, { type: "label", label: "Spaces" }, ...places.spaces.map((x) => item(`project:${x.id}`, x.name, `${x.shows ?? 0} project${x.shows === 1 ? "" : "s"}`))] : []),
      ...(places.projects.length ? [{ type: "separator" }, { type: "label", label: "Projects" }, ...places.projects.map((x) => item(`project:${x.id}`, x.name, x.in ? `in ${spaceName(x.in)}` : ""))] : []),
    ], { anchor: lens, align: "end" });
  }

  async function read() {
    const n = ++asked;
    try {
      const r = await call(`/plugins/connectors?q=${encodeURIComponent(String(search.value || "").trim())}&place=${encodeURIComponent(o.scope)}`);
      if (n !== asked || !open()) return;
      got = r;
      paint();
      // More arrive as their repositories are read: looked at again while the sheet is open.
      if (r.reading > 0) later(() => { if (open() && n === asked) void read(); }, 3000);
    } catch (e) {
      if (n === asked) {
        drawn = "";
        progress.toggleAttribute("hidden", true);
        list.replaceChildren(m("p", { class: "mcps-failed" }, errText(e)));
      }
    }
  }
  search.addEventListener("input", () => {
    if (typing) clearTimeout(typing);
    typing = later(() => void read(), 200);
  });

  /** @param {any} row */
  function rowEl(row) {
    const key = `${row.from}\n${row.name}`;
    const ctl = adding.has(key)
      ? btn("Adding…", "outline", () => {}, { disabled: true })
      : row.on === "here"
        ? m("span", { class: "cpick-state" }, "Added")
        : row.on === "all" && o.at !== "global"
          ? m("span", { class: "cpick-state" }, `On for ${row.onIn || "all chats"}`)
          : bringsMore(row)
            ? btn("Add…", "outline", () => more(row), { label: `Add ${row.title}…`, writes: true })
            : btn("Add", "outline", () => void add(row), { label: `Add ${row.title}`, writes: true });
    const meta = metaWords(row);
    return m("div", { class: "mcps-row cpick-row", "data-name": row.name },
      m("span", { class: "mcps-letter", "aria-hidden": "true" }, tileLetters(String(row.title || row.name))),
      m("div", { class: "mcps-text" },
        m("div", { class: "mcps-label" }, m("span", { class: "mcps-name", title: detailWords(row) }, row.title)),
        row.line ? m("div", { class: "mcps-meta cpick-line", title: row.line }, row.line) : null,
        meta ? m("div", { class: "mcps-meta cpick-how" }, meta) : null),
      m("span", { class: "mcps-ctl" }, ctl));
  }

  /**
   * A plugin the search names whose connectors are not known yet: its marketplace's words, and Checking… while it is
   * read — or that it could not be, its reason on hover (the owner's of 10-31: "users might end up mistaking that
   * connector doesn't exist").
   * @param {any} p
   */
  function laterEl(p) {
    const ctl = p.state === "failed"
      ? m("span", { class: "cpick-state", title: p.why || null }, LATER.failed)
      : m("span", { class: "cpick-state cpick-checking" }, m("span", { class: "tk-spin", "aria-hidden": "true", html: ICONS.loader }), LATER.reading);
    return m("div", { class: `mcps-row cpick-row is-later${p.state === "failed" ? " is-failed" : ""}`, "data-name": p.name },
      m("span", { class: "mcps-letter", "aria-hidden": "true" }, tileLetters(String(p.title || p.name))),
      m("div", { class: "mcps-text" },
        m("div", { class: "mcps-label" }, m("span", { class: "mcps-name" }, p.title)),
        p.line ? m("div", { class: "mcps-meta cpick-line", title: p.line }, p.line) : null),
      m("span", { class: "mcps-ctl" }, ctl));
  }

  /** An element drawn before, kept while what it shows stands. @param {string} key @param {string} sig @param {() => any} make */
  function keptEl(key, sig, make) {
    const had = rowEls.get(key);
    if (had?.sig === sig) return had;
    const made = { sig, el: make() };
    rowEls.set(key, made);
    return made;
  }
  /** A row's element, the one drawn before while its words and state stand. @param {any} row */
  const rowOf = (row) => keptEl(`${row.from}\n${row.name}`, JSON.stringify([row, adding.has(`${row.from}\n${row.name}`)]), () => rowEl(row));
  /** @param {any} p */
  const laterOf = (p) => keptEl(`later\n${p.from}\n${p.name}`, JSON.stringify(p), () => laterEl(p));

  /** The kind filter, each with how many the catalogue holds of it: a kind with none is left out, but the one picked. @param {any[]} rows */
  function paintKinds(rows) {
    const n = (/** @type {string} */ k) => (k === "all" ? rows.length : rows.filter((r) => kindOf(r) === k).length);
    const shown = KINDS.filter(([k]) => k === "all" || k === kind || n(k) > 0);
    const sig = JSON.stringify([kind, shown.map(([k]) => [k, n(k)])]);
    if (sig === kindsDrawn) return;
    kindsDrawn = sig;
    // The focus on the filter stays on its kind as it is drawn anew, a kind picked or a count read meanwhile — on the one
    // picked where its own is shown no more (the review of 12-10: either dropped it on the page).
    const active = /** @type {any} */ (globalThis).document?.activeElement;
    const had = active ? [...kindBtns].find(([, b]) => b === active)?.[0] : undefined;
    kindBtns.clear();
    for (const [k, words] of shown)
      kindBtns.set(k, m("button", { class: `set-seg-btn${k === kind ? " on" : ""}`, type: "button", role: "radio", "aria-checked": k === kind ? "true" : "false", tabindex: k === kind ? "0" : "-1", "data-kind": k, onclick: () => { kind = k; paint(); } },
        words, m("span", { class: "cpick-n" }, String(n(k)))));
    kinds.replaceChildren(...kindBtns.values());
    if (had) (kindBtns.get(had) || kindBtns.get(kind))?.focus?.();
  }

  function paint() {
    if (!got) return;
    progress.toggleAttribute("hidden", !(got.reading > 0));
    if (got.reading > 0) progressWords.replaceChildren(readingWords(got.reading, got.readable));
    if (got.none) {
      drawn = "";
      count.replaceChildren();
      kinds.replaceChildren();
      kindBtns.clear();
      kindsDrawn = "";
      const go = btn(GET_LIST, "default", () => void fetchList(go), { writes: true });
      list.replaceChildren(m("div", { class: "cpick-none" }, m("p", { class: "mcps-quiet" }, NO_LIST), go, m("p", { class: "mcps-hint" }, NO_LIST_QUIET)));
      return;
    }
    // Where they come from, once all are read: the progress stands in its place until then.
    const counted = got.reading > 0 ? "" : countWords(got.counts);
    count.replaceChildren(...(counted ? [counted] : []));
    const all = got.connectors || [];
    paintKinds(all);
    const rows = kind === "all" ? all : all.filter((/** @type {any} */ r) => kindOf(r) === kind);
    const pending = kind === "all" ? got.pending || [] : [];
    const q = String(search.value || "").trim();
    if (!rows.length && !pending.length) {
      drawn = "";
      const none = kind !== "all" && all.length
        ? q ? `None of this kind is named like "${q}".` : "None of this kind."
        : q ? (got.reading ? notYetWords(q) : `No connector is named like "${q}".`) : got.reading ? "Reading the marketplaces' plugins…" : "The marketplaces here list no connector.";
      list.replaceChildren(m("p", { class: "mcps-quiet" }, none));
      return;
    }
    // Before typing (the Designer's of 10-26): those Claude Code has installed, then the online services, then those
    // that run on this computer, A–Z in each; typing, one list as the search ranks it, then the plugins it names whose
    // connectors are not known yet. A kind picked shows its own, in one list.
    /** @type {[string, { sig: string, el: any }[]][]} */
    const groups = [];
    if (q || kind !== "all") groups.push(["", [...rows.map(rowOf), ...pending.map(laterOf)]]);
    else for (const k of /** @type {const} */ (["mine", "online", "local"])) groups.push([GROUPS[k], rows.filter((/** @type {any} */ r) => kindOf(r) === k).map(rowOf)]);
    // The list is read again every 3 s while marketplaces are read: rows that stand keep their elements, and a list
    // that stands whole is not drawn again, so no Add is replaced under a press.
    const shown = groups.filter(([, els]) => els.length);
    const sig = JSON.stringify([q, kind, shown.map(([label, els]) => [label, els.map((x) => x.sig)])]);
    if (sig === drawn) return;
    drawn = sig;
    list.replaceChildren(...shown.flatMap(([label, els]) => [...(label ? [m("h4", { class: "cpick-group" }, label)] : []), m("div", { class: "mcps-rows" }, ...els.map((x) => x.el))]));
  }

  /** @param {any} go */
  async function fetchList(go) {
    go.setAttribute("disabled", "");
    go.replaceChildren(m("span", { class: "zc-btn-label" }, "Getting the list…"));
    try {
      await call("/plugins/connectors/anthropic", { method: "POST", body: {} });
      await read();
    } catch (e) {
      toast(errText(e), "err");
      go.removeAttribute("disabled");
      go.replaceChildren(m("span", { class: "zc-btn-label" }, GET_LIST));
    }
  }

  /**
   * More than a connector: its plugin's sheet, the place picked, its hooks off; once installed, it goes on to its
   * connector's setup (Product's redesign of 12-10, 14: Add… stopped at the install) — the page's way where it gives
   * one, else this sheet's own, for the place it was installed for.
   * @param {any} row
   */
  function more(row) {
    d.close();
    openPluginSheet({
      from: row.from, name: row.name, place: o.scope, onDone: () => void o.refresh(), onToast: toast,
      onSetUp: (place, plugin, title) => {
        if (o.setUp) return o.setUp(place, plugin, title);
        const label = place === o.scope ? o.label : "";
        void openConnectorPick({ ...o, scope: place, at: layerOf(place), label, finish: plugin, finishTitle: title, start: undefined }, io);
      },
    });
  }

  /** Added: the catalogue gives way to its setup. @param {any} row */
  async function add(row) {
    const key = `${row.from}\n${row.name}`;
    adding.add(key);
    paint();
    try {
      const s = await call("/plugins/connectors/add", { method: "POST", body: { from: row.from, name: row.name, place: o.scope } });
      await o.refresh();
      toast(`${s.title} added for ${where}`);
      d.close();
      setupSheet({ label: o.label, ...s });
    } catch (e) {
      toast(errText(e), "err");
      adding.delete(key);
      paint();
    }
  }

  void read();
  if (o.start) {
    if (bringsMore(o.start)) more(o.start);
    else void add(o.start);
  }
  return d;
}

// ---- the first visit ------------------------------------------------------------------------------------------------

/** The services the first visit suggests (Product's redesign of 12-10), by their names in the marketplaces: each shown only where one lists it. */
export const SUGGESTED = Object.freeze(["github", "linear", "notion", "slack", "sentry", "figma", "playwright", "context7"]);

/**
 * The suggested services the catalogue lists, in `SUGGESTED`'s order, one each: the first the marketplaces list of
 * that name or title.
 * @param {any[]} rows  the catalogue's connectors
 */
export function suggestedOf(rows) {
  return SUGGESTED.flatMap((s) => {
    const row = rows.find((r) => String(r.name || "").toLowerCase() === s || String(r.title || "").toLowerCase() === s);
    return row ? [row] : [];
  });
}

/**
 * How a suggested service connects, under its name: the value to paste, an online service or a program this computer
 * runs, and what else its plugin brings: "Online service · 2 skills too".
 * @param {any} row
 */
export function suggestWords(row) {
  const needs = row.needs || [];
  const how = needs.length > 1 ? `Paste ${needs.length} values` : needs.length ? `Paste ${withArticle(lowered(String(needs[0])))}` : isOnline(row) ? "Online service" : "Runs on this computer";
  const more = moreParts(row.more || {});
  return more.length ? `${how} · ${listWords(more)} too` : how;
}

/**
 * The import card's words, from Import's read of the other apps' files (`/mcp-servers/import`): what each keeps that can
 * come in — "Claude Desktop has 3 connectors and Cursor has 1. Bring them over." —, or the apps it reads.
 * @param {any} found  its answer, or null where it was not read
 */
export function elsewhereWords(found) {
  const sources = found?.sources || [];
  const apps = sources
    .map((/** @type {any} */ s) => ({ label: String(s.label), n: (s.servers || []).filter((/** @type {any} */ f) => f.mark === "new" || f.mark === "taken").length }))
    .filter((/** @type {{ n: number }} */ a) => a.n);
  if (!apps.length) return `${sources.length ? listWords(sources.map((/** @type {any} */ s) => String(s.label))) : "Other apps"} can keep connectors of their own: bring them over.`;
  const said = apps.map((/** @type {{ label: string, n: number }} */ a, /** @type {number} */ i) => `${a.label} has ${i ? a.n : `${a.n} connector${a.n === 1 ? "" : "s"}`}`);
  return `${listWords(said)}. Bring ${apps.length === 1 && apps[0].n === 1 ? "it" : "them"} over.`;
}

/**
 * The first visit's way in (Product's redesign of 12-10), in place of a list with no connector yet: Connect your first
 * service, with the suggested services the marketplaces list — each with how it connects, and Add, which adds it as
 * the catalogue's own Add does —, and Browse all; then a connector from another app, and one by hand. The catalogue
 * and the other apps' files are read once, as it is made; with no marketplace on this computer, Get the list.
 * @param {{ scope: string, onAdd: (row: any) => void, onBrowse: () => void, onImport: () => void, onManual: () => void, onToast?: (msg: string, kind?: string) => void }} o
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, later?: (fn: () => void, ms: number) => any }} [io]
 */
export function connectorWelcome(o, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const later = io.later || ((fn, ms) => setTimeout(fn, ms));
  /** A small button; `extra.writes`: it changes what Filament keeps, so a view-only device's page offers it not. */
  const btn = (/** @type {string} */ label, /** @type {string} */ variant, /** @type {() => void} */ onClick, /** @type {Record<string, any>} */ extra = {}) =>
    m("button", { class: `zc-btn zc-btn-v-${variant} zc-btn-s-sm`, type: "button", onclick: onClick, ...(extra.writes ? { "data-writes": "" } : {}), ...(extra.label ? { "aria-label": extra.label } : {}), ...(extra.disabled ? { disabled: "" } : {}) },
      extra.html ? m("span", { class: "zc-btn-ic", html: extra.html }) : null, m("span", { class: "zc-btn-label" }, label));
  const grid = m("div", { class: "cwel-grid" }, m("p", { class: "mcps-quiet" }, "Reading the marketplaces…"));
  const browse = m("span", { class: "cwel-browse" }, btn("Browse all connectors…", "outline", () => o.onBrowse(), { html: ICONS.search }));
  const elsewhere = m("p", {}, elsewhereWords(null));
  const card = (/** @type {string} */ glyph, /** @type {string} */ title, /** @type {any} */ words, /** @type {any} */ act) =>
    m("div", { class: "cwel-card cwel-way" }, m("span", { class: "cwel-tile", "aria-hidden": "true", html: glyph }), m("div", { class: "cwel-text" }, m("b", {}, title), words), act);
  const el = m("div", { class: "cwel", "data-key": "welcome" },
    m("div", { class: "cwel-card cwel-first" },
      m("div", { class: "cwel-head" },
        m("span", { class: "cwel-tile is-accent is-lg", "aria-hidden": "true", html: ICONS.plug }),
        m("div", { class: "cwel-text" }, m("b", {}, "Connect your first service"), m("p", {}, "Your agents can then read and act in it: open issues, query a database, search your docs."))),
      m("div", { class: "cwel-label" }, "Suggested"),
      grid,
      browse),
    m("div", { class: "cwel-pair" },
      card(ICONS.download, "Already set up in another app?", elsewhere, btn("Import…", "outline", () => o.onImport(), { writes: true })),
      card(ICONS.wrench, "Not in the list?", m("p", {}, "Set up any MCP server by hand: a program on this computer or an online address."), btn("Set up by hand…", "outline", () => o.onManual(), { writes: true }))));

  /** @param {any} got */
  function paint(got) {
    if (got.none) {
      const go = btn(GET_LIST, "default", () => void fetchList(go), { writes: true });
      grid.replaceChildren(m("div", { class: "cwel-none" }, m("p", { class: "mcps-quiet" }, NO_LIST), go));
      return;
    }
    const rows = got.connectors || [];
    const shown = suggestedOf(rows);
    browse.replaceChildren(btn(`Browse all ${rows.length} connectors…`, "outline", () => o.onBrowse(), { html: ICONS.search }), m("span", { class: "cwel-quiet" }, "From the marketplaces Claude Code and Codex use"));
    grid.replaceChildren(...(shown.length
      ? shown.map((row) =>
        m("div", { class: "cwel-svc", "data-name": row.name },
          m("span", { class: "mcps-letter", "aria-hidden": "true" }, tileLetters(String(row.title || row.name))),
          m("div", { class: "cwel-svc-main" }, m("b", {}, row.title), m("span", { title: suggestWords(row) }, suggestWords(row))),
          btn(bringsMore(row) ? "Add…" : "Add", "outline", () => o.onAdd(row), { label: `Add ${row.title}`, writes: true })))
      : [m("p", { class: "mcps-quiet" }, got.reading ? "Reading the marketplaces' plugins…" : "The marketplaces here suggest none of these: Browse all finds what they list.")]));
  }

  /** @param {any} go */
  async function fetchList(go) {
    go.setAttribute("disabled", "");
    try {
      await call("/plugins/connectors/anthropic", { method: "POST", body: {} });
      await read();
    } catch (e) {
      o.onToast?.(errText(e), "err");
      go.removeAttribute("disabled");
    }
  }

  // More arrive as the marketplaces' repositories are read: looked at again while it is on the page.
  async function read() {
    try {
      const got = await call(`/plugins/connectors?q=&place=${encodeURIComponent(o.scope)}`);
      paint(got);
      if (got.reading > 0) later(() => { if (el.isConnected !== false) void read(); }, 3000);
    } catch (e) {
      grid.replaceChildren(m("p", { class: "mcps-failed" }, errText(e)));
    }
  }

  void read();
  void call(`/mcp-servers/import?scope=${encodeURIComponent(o.scope)}`).then((found) => elsewhere.replaceChildren(elsewhereWords(found)), () => {});
  return el;
}

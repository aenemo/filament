// @ts-check
// Settings › Agent loop (HarnessV4_Settings_Plan HS-4): Filament's own agent, drawn by hand (the owner's of 11-09: "what
// the hell is this hard coded json, get rid of it"): only what is set here, each row with a control of its own — no
// list as JSON or as lines of text. The folders it may work in, a list with Browse and × as Permissions' folders are
// (the fence on a listener open beyond this machine, said over it); the reader's model on Settings' model picker; the
// result cap; tree snapshots; the variables its commands are given beside what a build needs, a list of names as the
// folders are, each with where its value comes from and a value to paste (`agentLoop.envPass`, r-hands of 11-12;
// tools/passed-env.js); where sub-agents that change files work, in the New chat board's
// words, and the way to how soon they compact, which Library › Agents sets; the web hands.
// What another place sets is left to it (ui/lib/agent-loop-rows.js), and so is the loop's system prompt, the console's
// Prompts page's. Each row is kept at once (lib/config-rows.js). Under them, whether a turn a restart cut off goes on
// by itself (`sessions.resumeAfterRestart`, HarnessV3-TaskGraph-v2 TG2-D83): a chat's, a coding agent's too. And after
// how many minutes Filament checks in on an agent that ended its turn while its background command runs on
// (`sessions.idleWakeMinutes`, app/sessions/idle-wake.js, the owner's of 11-08), 0 for never. Last, whether a commit the
// agent makes ends with Filament's co-author line (`sessions.commitTrailer`, the loop's prompt version 108), on by default.
import { h } from "../../lib/dom.js";
import { api } from "../lib/api.js";
import { ICONS } from "../lib/icons.js";
import { segment } from "../lib/fields.js";
import { browseFolder, pathExample } from "../lib/folder-browse.js";
import { state } from "../state.js";
import { mountConfigPage, valueWords } from "../lib/config-rows.js";
import { createModelSelect } from "../composer/model.js";
import { WORKSPACE_SEG } from "../conversation/start-board.js";
import { routeFor } from "../lib/router.js";
import { AGENTS_PAGE } from "../../lib/agents-page.js";

/** The idle wake's row, as the page and its search name it. */
const IDLE_LABEL = "Check in on an idle agent after (minutes)";
/** The co-author line's row, as the page and its search name it. */
const TRAILER_LABEL = "Filament as co-author on commits";
/** The row of the variables commands are given whatever their names read like, as the page and its search name it. */
const PASS_LABEL = "Variables passed to commands";
/** What that row lists, under its name. */
const PASS_DESC = "Commands Filament runs get what a build, a test or git needs of your environment and nothing that reads like a secret. A variable named here is passed whatever its name or value says: an API key, a proxy whose address carries a password, a licence file's path, an SDK's home. Its value is the one you paste here — a secret only: it is sealed in Filament and hidden wherever it appears, in every chat —; else Filament's environment's, or yours as it stands now. A pasted value reaches neither another computer's agents nor a dashboard's commands, nor a coding agent under a name it signs in by.";
/** Where a variable's value comes from, in the chip beside its name and its line on hover (`GET /api/env-pass`). */
export const FROM_WORDS = Object.freeze({
  sealed: ["Pasted", "The value you pasted, sealed in Filament and hidden wherever a command Filament runs prints it"],
  filament: ["Filament's environment", "Filament's own environment holds it, as it was when Filament started"],
  user: ["Your variables", "Your user environment variables hold it, as they stand now"],
  system: ["System variables", "The system's environment variables hold it, as they stand now"],
  launchd: ["launchd", "launchd's environment holds it (launchctl setenv), as it stands now"],
});
/** A variable with no value anywhere, in its chip and on hover. */
export const NOT_SET_WORDS = Object.freeze(["Not set", "Commands get nothing for it: paste a value, or set it in your environment"]);
/** The same chip's line on hover for a name no value is pasted for: lowercase, or one programs run what it names. */
export const ENV_ONLY_TITLE = "Commands get nothing for it: set it in your environment (no value is pasted for this name)";
/** The row of the steps a stretch with no words to the person runs before the agent is asked to say where things stand. */
const QUIET_LABEL = "Steps before it says where things stand";
/** What the reader's model does, under its row. */
const READER_DESC = "A cheap model that reads files for the agent and answers its one question (delegate_read), so the agent's own context never carries them. Not set: the agent reads for itself. A coding agent's model reads with hands of its own, so none is offered.";
/** Where sub-agents edit, before the words of the choice in force. */
const WHERE_DESC = "Where sub-agents that change files work, in every chat that has not chosen its own on its New chat board.";
/** The row that sends how soon sub-agents compact to the one place it is set, as the page and its search name it. */
const SOON_LABEL = "How soon they compact";
/** What that row says, beside its way there. */
const SOON_DESC = "The most a sub-agent's context holds before it compacts is set beside the agents themselves, under Every sub-agent, for every chat.";

/** Settings search's words for this page (search.js, HS-D68): each row it draws, in its order. */
export const SEARCH_ROWS = Object.freeze([
  { path: "agentLoop.roots", label: "Roots" },
  { path: "agentLoop.readerModel", label: "Reader model", desc: READER_DESC },
  { path: "agentLoop.resultCapChars" },
  { path: "agentLoop.treeSnapshots" },
  { path: "agentLoop.quietSteps", label: QUIET_LABEL },
  { path: "agentLoop.envPass", label: PASS_LABEL, desc: PASS_DESC },
  { path: "agentLoop.subagents.workspace", label: "Where they edit", desc: WHERE_DESC },
  { label: SOON_LABEL, desc: SOON_DESC },
  { path: "agentLoop.web.searchEndpoint" },
  { path: "agentLoop.web.searchProvider" },
  { path: "agentLoop.web.searchApiKey" },
  { path: "agentLoop.web.allowPrivate" },
  { path: "sessions.resumeAfterRestart", label: "Go on after a restart" },
  { path: "sessions.idleWakeMinutes", label: IDLE_LABEL },
  { path: "sessions.commitTrailer", label: TRAILER_LABEL },
]);

/**
 * @param {HTMLElement} body
 * @param {{ onToast?: (msg: string, kind?: string) => void, onChanged?: () => void }} [cb]
 * @param {{ h?: typeof h, api?: (path: string, o?: any) => Promise<any>, modelSelect?: typeof createModelSelect, pick?: any }} [io]
 *   `modelSelect`: the model picker; `pick`: the computer's own folder dialog (lib/folder-browse.js)
 */
export function renderAgentLoop(body, cb = {}, io = {}) {
  const m = io.h || h;
  const call = io.api || api;
  const pickModel = io.modelSelect || createModelSelect;
  /** The models a route answers, as the composer's picker offers them; read once, then handed to the picker drawn last. */
  const offered = { models: /** @type {any[]} */ ([]), families: /** @type {any[]} */ ([]) };
  /** @type {ReturnType<typeof createModelSelect> | null} */
  let picker = null;
  /** What is typed in Roots' field outlives the page drawn again: a refused path stays to be put right (HC-84). */
  let typed = "";
  /** And what is typed in the variables' field, the same way. */
  let typedName = "";

  mountConfigPage(body, cb, io, {
    // Over the rows, a listener open beyond this machine while no root is listed, in the server's words (`exposed` on
    // /state): Roots below is where it ends.
    rows: (kit) => [
      kit.state?.exposed ? kit.note(kit.state.exposed, "warn") : null,
      kit.head("Where it works"),
      kit.field("agentLoop.roots", { label: "Roots", wide: true, control: () => rootsList(kit) }),
      kit.head("Its tools"),
      kit.field("agentLoop.readerModel", { label: "Reader model", desc: READER_DESC, control: () => readerPick(kit) }),
      kit.field("agentLoop.resultCapChars"),
      kit.field("agentLoop.treeSnapshots"),
      kit.head("Keeping you informed"),
      kit.field("agentLoop.quietSteps", { label: QUIET_LABEL }),
      kit.head("Its commands"),
      kit.field("agentLoop.envPass", { label: PASS_LABEL, desc: PASS_DESC, wide: true, control: () => namesList(kit) }),
      kit.head("Sub-agents"),
      kit.field("agentLoop.subagents.workspace", { label: "Where they edit", desc: `${WHERE_DESC} ${whereNow(kit)[2]}.`, wide: true, control: (label) => whereSeg(kit, label) }),
      kit.row(SOON_LABEL, SOON_DESC, m("a", { class: "inst-link", href: routeFor("library", { page: "agents" }) }, AGENTS_PAGE)),
      kit.head("Web"),
      kit.field("agentLoop.web.searchEndpoint"),
      kit.field("agentLoop.web.searchProvider"),
      kit.field("agentLoop.web.searchApiKey"),
      kit.field("agentLoop.web.allowPrivate"),
      kit.head("After a restart"),
      kit.field("sessions.resumeAfterRestart", { label: "Go on after a restart" }),
      kit.head("While a command runs"),
      kit.field("sessions.idleWakeMinutes", { label: IDLE_LABEL }),
      kit.head("Commits"),
      kit.field("sessions.commitTrailer", { label: TRAILER_LABEL }),
    ].filter(Boolean),
  });
  // A coding agent's model is no reader: one would read with hands of its own (the server refuses it at the turn).
  call("/models?all=1").then((c) => {
    offered.models = (c?.models || c?.data || []).filter((/** @type {any} */ x) => !x?.codingAgent);
    offered.families = (c?.families || []).filter((/** @type {any} */ f) => !f?.codingAgent);
    picker?.setModels(offered.models);
    picker?.setFamilies?.(offered.families);
  }, () => {});

  /** Roots: each folder with its ×, then a path to add, typed or browsed. @param {import("../lib/config-rows.js").ConfigKit} kit */
  function rootsList(kit) {
    const path = "agentLoop.roots";
    const now = kit.value(path);
    const list = Array.isArray(now) ? now.map(String) : [];
    // The page is drawn again before a write answers: a path the list now holds was kept, and its field is emptied.
    if (list.includes(typed.trim())) typed = "";
    /** @param {string[]} next */
    const keep = (next) => kit.setField(path, next);
    const items = list.map((f, i) => m("div", { class: "nset-item" }, m("span", { class: "nset-path" }, f),
      m("button", { class: "nset-x", type: "button", title: `Stop working in ${f}`, "aria-label": `Remove ${f}`, html: ICONS.x, onclick: () => void keep(list.filter((_, j) => j !== i)) })));
    const input = /** @type {any} */ (m("input", { class: "zc-input nset-in nset-mono", type: "text", placeholder: `A whole path: ${pathExample(state.platform, "work", "D")}`, spellcheck: "false", autocomplete: "off", "aria-label": "A folder to add", value: typed }));
    const dirs = m("div", { class: "browse-dirs hidden" });
    const add = async () => {
      const p = String(input.value || "").trim();
      if (!p) { input.focus?.(); return; }
      if (list.includes(p)) { cb.onToast?.(`${p} is listed already`); return; }
      typed = p;
      await keep([...list, p]);
    };
    input.oninput = () => { typed = String(input.value || ""); };
    input.onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } };
    const adder = m("div", { class: "nset-add" }, input,
      m("span", { class: "nset-add-acts" },
        m("button", { class: "ghost sm", type: "button", onclick: () => void browseFolder(input, /** @type {any} */ (dirs), (w) => cb.onToast?.(w, "err"), io) }, "Browse…"),
        m("button", { class: "ghost sm", type: "button", onclick: () => void add() }, "Add")));
    return m("div", { class: "nset-list" },
      items.length ? m("div", { class: "nset-items" }, ...items) : m("p", { class: "nset-none" }, "None: any folder, while Filament is reached from this computer alone. Reached from beyond it, no turn runs until one is listed."),
      adder, dirs);
  }

  /**
   * The variables passed to commands: each name with where its value comes from, Set value… where the server says one
   * may be pasted for it, Forget value where one was, and its × (which forgets that value too); then a name to add, as
   * Roots' folders are.
   * @param {import("../lib/config-rows.js").ConfigKit} kit
   */
  function namesList(kit) {
    const path = "agentLoop.envPass";
    const now = kit.value(path);
    const list = Array.isArray(now) ? now.map(String) : [];
    // As Roots': a name the list now holds was kept, and its field is emptied; a refused one stays to be put right.
    if (list.includes(typedName.trim())) typedName = "";
    /** @param {string[]} next */
    const keep = (next) => kit.write({ set: { [path]: next } }, (r) => `${PASS_LABEL}: ${valueWords(r.values?.[path])}`);
    /** Each name's chip, Set value… and Forget value, said once the server answers where its value comes from. @type {Map<string, { chip: any, set: any, forget: any }>} */
    const shown = new Map();
    /** Where each value comes from, as an answer of `/env-pass` says. @param {any} names */
    const show = (names) => {
      for (const n of Array.isArray(names) ? names : []) {
        const s = shown.get(String(n?.name));
        if (!s) continue;
        const [words, title] = FROM_WORDS[/** @type {keyof typeof FROM_WORDS} */ (n.from)] || NOT_SET_WORDS;
        s.chip.replaceChildren(words);
        s.chip.setAttribute("title", n.from || n.pastes ? title : ENV_ONLY_TITLE);
        s.set.setAttribute("class", n.pastes ? "ghost sm" : "ghost sm hidden");
        s.chip.setAttribute("class", `nset-src${n.from === "sealed" ? " is-here" : n.from ? "" : " is-none"}`);
        s.forget.setAttribute("class", n.from === "sealed" ? "ghost sm" : "ghost sm hidden");
      }
    };
    /** A value pasted, or forgotten (`value` null): said in a toast, and the chips as the server then says. @param {string} n @param {string | null} value */
    const sendValue = async (n, value) => {
      try {
        const r = await call(`/env-pass/${encodeURIComponent(n)}`, value == null ? { method: "DELETE" } : { method: "PUT", body: { value } });
        cb.onToast?.(value == null ? `${n}: the pasted value is forgotten` : `${n}: kept sealed, every command from the next one gets it`);
        show(r?.names);
        return true;
      } catch (/** @type {any} */ e) {
        cb.onToast?.(`${value == null ? "Not forgotten" : "Not kept"}: ${String(e?.body?.error || e?.message || e)}`, "err");
        return false;
      }
    };
    const items = list.map((n, i) => {
      const item = m("div", { class: "nset-item" });
      const name = m("span", { class: "nset-path" }, n);
      const chip = m("span", { class: "nset-src" }, "…");
      const set = m("button", { class: "ghost sm hidden", type: "button", onclick: () => pasting() }, "Set value…");
      const forget = m("button", { class: "ghost sm hidden", type: "button", onclick: () => void sendValue(n, null) }, "Forget value");
      const remove = m("button", { class: "nset-x", type: "button", title: `Stop passing ${n}, forgetting a value pasted for it`, "aria-label": `Remove ${n}`, html: ICONS.x, onclick: () => void keep(list.filter((_, j) => j !== i)) });
      const resting = () => item.replaceChildren(name, chip, set, forget, remove);
      // Set value…: a field that never shows what is typed, with Keep and Cancel, in the name's own row.
      function pasting() {
        const field = /** @type {any} */ (m("input", { class: "zc-input nset-in nset-mono", type: "password", placeholder: `${n}'s value`, spellcheck: "false", autocomplete: "off", "aria-label": `${n}'s value` }));
        const send = async () => {
          const v = String(field.value || "");
          if (!v) { field.focus?.(); return; }
          if (await sendValue(n, v)) resting();
        };
        field.onkeydown = (/** @type {KeyboardEvent} */ e) => {
          if (e.key === "Enter") { e.preventDefault(); void send(); }
          else if (e.key === "Escape") { e.preventDefault(); resting(); }
        };
        item.replaceChildren(name, field, m("span", { class: "nset-add-acts" }, m("button", { class: "ghost sm", type: "button", onclick: () => void send() }, "Keep"), m("button", { class: "ghost sm", type: "button", onclick: resting }, "Cancel")));
        field.focus?.();
      }
      resting();
      shown.set(n, { chip, set, forget });
      return item;
    });
    // A read that fails draws no chips: no word on where a value comes from beats a wrong one.
    if (list.length)
      call("/env-pass").then((r) => show(r?.names), () => {
        for (const s of shown.values()) s.chip.setAttribute("class", "nset-src hidden");
      });
    const input = /** @type {any} */ (m("input", { class: "zc-input nset-in nset-mono", type: "text", placeholder: "A variable's name: HTTPS_PROXY", spellcheck: "false", autocomplete: "off", "aria-label": "A variable to pass", value: typedName }));
    const add = async () => {
      const n = String(input.value || "").trim();
      if (!n) { input.focus?.(); return; }
      if (list.includes(n)) { cb.onToast?.(`${n} is listed already`); return; }
      typedName = n;
      await keep([...list, n]);
    };
    input.oninput = () => { typedName = String(input.value || ""); };
    input.onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } };
    const adder = m("div", { class: "nset-add" }, input, m("span", { class: "nset-add-acts" }, m("button", { class: "ghost sm", type: "button", onclick: () => void add() }, "Add")));
    return m("div", { class: "nset-list" },
      items.length ? m("div", { class: "nset-items" }, ...items) : m("p", { class: "nset-none" }, "None: only what Filament passes by itself."),
      adder);
  }

  /** Reader model: Settings' model picker; Use the default puts none back. @param {import("../lib/config-rows.js").ConfigKit} kit */
  function readerPick(kit) {
    const path = "agentLoop.readerModel";
    const pick = pickModel({
      onChange: (name) => void kit.setField(path, name),
      onUseDefault: () => void kit.write({ unset: [path] }, () => "Reader model: none, the agent reads for itself"),
      defaultDesc: "None: the agent reads for itself",
      blank: "None",
    });
    pick.el.setAttribute("aria-label", "Reader model");
    pick.setModels(offered.models);
    pick.setFamilies?.(offered.families);
    pick.set(String(kit.value(path) || ""));
    picker = pick;
    return pick.el;
  }

  /** The choice in force, as the New chat board's row reads it. @param {import("../lib/config-rows.js").ConfigKit} kit */
  function whereNow(kit) {
    const w = String(kit.value("agentLoop.subagents.workspace") || "");
    return WORKSPACE_SEG.find(([id]) => id === w) || WORKSPACE_SEG[0];
  }

  /** Where they edit: the board's four, each with its words on hover. @param {import("../lib/config-rows.js").ConfigKit} kit @param {string} label */
  function whereSeg(kit, label) {
    const path = "agentLoop.subagents.workspace";
    const [now] = whereNow(kit);
    return segment(m, WORKSPACE_SEG.map(([value, name, title]) => ({ value, label: name, title })), now, (v) => {
      if (v !== now) void kit.write({ set: { [path]: v } }, (r) => `${label}: ${WORKSPACE_SEG.find(([id]) => id === r.values?.[path])?.[1] || r.values?.[path]}`);
    }, label);
  }
}

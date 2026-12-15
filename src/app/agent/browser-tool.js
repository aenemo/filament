// @ts-check
// The `browser` tool (HarnessV4_Browser_Plan BR2): its schema and words, whether a session offers it, and its gate.
// Offered by the session's switch `plugins.browser` alone (BR-D5) — not by whether the desktop app is connected or
// Chrome found on this machine, so the tool's bytes never move with either; a call with neither answers in words
// (app/browser/host.js). The gate:
// looking runs in every mode, as web_fetch does; acting — click, type, press, select, evaluate — is refused in
// read-only, runs in Full access, and in Edit mode asks the developer once per site, a yes kept for the chat (BR-D6).
// A rule names a site by the page the call works on (rules.js `subjectsOf`, BR-D7). Every agent of the chat has it —
// a sub-agent and a fork in tabs of their own, a coding agent through Filament's MCP server (HarnessV4_AgentTools_Plan
// AT-D2, AT-D6, AT-D7; BR-D13 gave sub-agents none). `resize` sets a tab's page to a size of its own, a look and no act
// (HarnessV4_BrowserSize_Plan BS2).
import { ACTIONS, BROWSER, acts, actionOf, actingSteps, browserArgWords, siteOf, wholeUrl } from "../../core/browser.js";

export { BROWSER };

export const BROWSER_TOOL = Object.freeze({
  name: BROWSER,
  description: "Use the Browser pane for sites and localhost in the Filament desktop app's Chromium, or Chrome on this machine. Read the guide before first use. Act by snapshot ref. Never enter a password, payment detail or secret the person did not give for this page. Ask them to take over.",
  input_schema: Object.freeze({
    type: "object",
    properties: {
      action: { type: "string", enum: ["guide", ...ACTIONS], description: "Browser operation." },
      url: { type: "string", description: "Address for navigate or new tab." },
      ref: { type: "string", description: "Snapshot handle, e.g. e12." },
      text: { type: "string", description: "Text to type or wait for." },
      clear: { type: "boolean", description: "Clear before typing." },
      submit: { type: "boolean", description: "Enter after typing." },
      key: { type: "string", description: "Key or chord to press." },
      value: { type: "string", description: "Option value or text." },
      double: { type: "boolean", description: "Double click." },
      direction: { type: "string", enum: ["down", "up", "left", "right"], description: "Scroll direction." },
      amount: { type: "number", description: "Scroll pixels." },
      expression: { type: "string", description: "JavaScript to evaluate." },
      ms: { type: "number", description: "Wait up to 30000 ms." },
      gone: { type: "boolean", description: "Wait for text to disappear." },
      errors: { type: "boolean", description: "Console warnings and errors only." },
      failed: { type: "boolean", description: "Network failures only." },
      op: { type: "string", enum: ["list", "new", "select", "close"], description: "Tab operation." },
      tab: { type: "string", description: "Tab id from list." },
      size: { type: "string", enum: ["desktop", "laptop", "tablet", "phone"], description: "Viewport preset." },
      width: { type: "number", description: "Custom width, 320-2560." },
      height: { type: "number", description: "Custom height, 320-1600." },
      steps: { type: "array", items: { type: "object" }, description: "Up to 20 actions. Exclude batch and tabs." },
      snapshot: { type: "boolean", description: "False skips automatic snapshots." },
    },
    required: ["action"],
  }),
});

/**
 * Whether a session offers the tool: its switch on, and not switched off in its tools (`loop.tools`).
 * @param {any} doc  the effective settings document @param {readonly string[]} [off]  the tools switched off
 */
export const browserOffered = (doc, off = []) => doc?.plugins?.browser === true && !off.includes(BROWSER);

/**
 * The site a call first acts on: the page's for one act, a batch's at its first acting step — after the navigations
 * before it. "" where it acts on no web page (none yet, about:blank) or does not act.
 * @param {any} input @param {string} page  the address the chat's browser shows now
 */
export function actingSite(input, page) {
  if (actionOf(input) !== "batch") return acts(input) ? siteOf(page) : "";
  let at = String(page || "");
  for (const s of Array.isArray(input?.steps) ? input.steps : []) {
    if (actionOf(s) === "navigate") at = wholeUrl(String(s.url || ""));
    else if (acts(s)) return siteOf(at);
  }
  return "";
}

/**
 * The question an act on a site asks the developer.
 * @param {string} site @param {any} input
 */
export function browserQuestion(site, input) {
  const first = actingSteps(input)[0] || input;
  const holds = `An allow lets me act on ${site} for the rest of this chat (the Browser pane's ⋯ takes it back)`;
  return `May I act on ${site} in the browser? First: ${browserArgWords(first)}. ${holds}; looking needs none. Answer /allow, or say what to do instead.`;
}

/** Read-only's refusal of an act, in the words the model reads. */
export const BROWSER_READ_ONLY =
  "Not run: this chat is read-only — the browser may look (navigate, snapshot, text, screenshot, console, network) but not act on a page (click, type, press, select, evaluate). Say what you would have done, or ask the developer to change the mode.";

/**
 * The gate for one call of the tool (BR-D6): looking runs; acting is refused in read-only, runs in Full access, and in
 * Edit mode runs on a site the developer said yes to for this chat, else asks.
 * @param {import("./prompt.js").PermissionMode} mode @param {any} input
 * @param {{ page?: string, allowed?: (site: string) => boolean }} [o]
 * @returns {{ verdict: "run" } | { verdict: "ask", question: string } | { verdict: "refuse", text: string }}
 */
export function browserGate(mode, input, { page = "", allowed = () => false } = {}) {
  if (!actingSteps(input).length) return { verdict: "run" };
  if (mode === "read-only") return { verdict: "refuse", text: BROWSER_READ_ONLY };
  if (mode === "auto") return { verdict: "run" };
  const site = actingSite(input, page);
  if (!site || allowed(site)) return { verdict: "run" };
  return { verdict: "ask", question: browserQuestion(site, input) };
}

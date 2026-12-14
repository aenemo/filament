// @ts-check
// Every model choice is the composer's model picker (the owner's of 10-28: "anywhere in the harness where model picker
// is used, have it use our standard model picker we have and not just a list of all the models"). The flow box's Runs
// on (test/flow-page.test.js) and the message box's `/` list: no rows of `agent/<model>` ids any more, one row, Change
// the model…, that opens the box's picker on the words typed (the Designer's of 10-28).
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { stubDocument } from "./helpers/dom-stub.js";

const settle = () => new Promise((r) => setTimeout(r, 10));

// The page's API client keeps the `fetch` it finds when it is first imported: the stand-in goes first.
const g = /** @type {any} */ (globalThis);
const realFetch = g.fetch;
let previews = 0;
g.fetch = async (/** @type {string} */ url) => ({
  ok: true, status: 200,
  json: async () => {
    if (String(url).endsWith("/account-priorities/codex/preview")) {
      previews++;
      return {
        active: true, current: "home", chosen: { upstream: "work" }, backup: "home",
        rows: [{ upstream: "work", billing: "plan" }, { upstream: "home", billing: "plan" }],
      };
    }
    if (String(url).startsWith("/api/commands")) return { groups: [{ title: "In any chat", commands: [{ command: "/status", summary: "The chat's state" }, { command: "/flow <words>" }] }] };
    if (String(url).endsWith("/agent-commands")) return { agent: "Example", commands: [{ name: "workflow" }, { name: "FLOW" }, { name: "workflow-status" }] };
    return {};
  },
});
const { createSlashPanel, modelRow } = await import("../src/ui/harness/composer/slash.js");
const { createModelSelect } = await import("../src/ui/harness/composer/model.js");
after(() => { g.fetch = realFetch; });

const MODELS = [{ id: "claude-opus-5-5", upstream: "anthropic" }, { id: "glm-5.3", upstream: "zai" }];

// (fails before: yes — the / list listed up to 8 rows of agent/<model> ids, a pick switching the model at once)
test("the / list's way to the model: one row, last, with nothing typed, with words of \"model\", or words the picker finds a model for", () => {
  const cb = { onOpenModel: () => {}, modelMatches: (/** @type {string} */ q) => ["opus", "glm"].includes(q), modelKey: () => "Ctrl+M" };
  assert.deepEqual(modelRow(cb, ""), [{ section: "Model", kind: "model", label: "Change the model…", insert: "", picker: "", detail: "Opens the model picker · Ctrl+M" }]);
  assert.equal(modelRow(cb, "mod")[0]?.picker, "", "words of \"model\": the picker opens unsearched");
  assert.deepEqual(modelRow(cb, "Opus").map((r) => [r.picker, r.detail]), [["Opus", "Opens the model picker on “Opus”"]]);
  assert.deepEqual(modelRow(cb, "status"), [], "words that find no model: no row");
  assert.deepEqual(modelRow({}, ""), [], "a panel with no picker to open: none");
});

describe("the / panel and the box's picker", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  before(() => { doc = stubDocument(); });
  after(() => { doc.restore(); });

  test("/opus: no list of models; Change the model… takes the typed word away and opens the picker on it", async () => {
    /** @type {any[][]} */
    const calls = [];
    const panel = createSlashPanel({
      onInsert: (text) => calls.push(["insert", text]),
      onOpenModel: (q) => calls.push(["picker", q]),
      modelMatches: (q) => q === "opus",
    });
    await panel.open("/", "opus");
    await settle();
    const rows = /** @type {any[]} */ (panel.el.querySelectorAll(".slash-row"));
    assert.deepEqual(rows.map((r) => r.querySelector(".slash-label")?.textContent), ["Change the model…"], "no agent/ ids, no model names");
    assert.equal(panel.el.querySelector(".slash-head-title")?.textContent, "opus");
    rows[0].dispatch("click");
    assert.deepEqual(calls, [["insert", ""], ["picker", "opus"]]);
    assert.equal(panel.isOpen(), false);
    await panel.open("/", "");
    await settle();
    const all = /** @type {any[]} */ (panel.el.querySelectorAll(".slash-row")).map((r) => r.querySelector(".slash-label")?.textContent);
    assert.deepEqual(all, ["/status", "/workflow <words>", "Change the model…"], "nothing typed: the commands, then the row, last");
    assert.equal(panel.el.querySelector(".slash-head-title")?.textContent, "Commands");
  });

  test("the two Workflow spellings share a single action even if the coding agent advertises both", async () => {
    /** @type {string[]} */
    const inserted = [];
    const panel = createSlashPanel({ onInsert: (text) => inserted.push(text), getAgentRun: () => "r1" });
    await panel.open("/", "flow");
    const rows = /** @type {any[]} */ (panel.el.querySelectorAll(".slash-row"));
    assert.deepEqual(rows.map((r) => r.querySelector(".slash-label")?.textContent), ["/workflow-status", "/workflow <words>"]);
    rows[1].dispatch("click");
    assert.deepEqual(inserted, ["/workflow "]);
  });

  test("an open model picker follows late chat settings and account updates", async () => {
    let ready = false;
    const picker = createModelSelect({ accountChoice: () => ready ? {
      session: "s1", model: "codex/gpt-test", automatic: "codex", save: async () => true,
    } : null });
    const rows = /** @type {any} */ (["work", "home"].map((upstream) => ({
      upstream, agent: "codex", label: upstream === "home" ? "Personal" : "Work",
      priority: { policy: { order: ["work", "home"] }, failover: true },
    })));
    picker.setModels([{ id: "codex/gpt-test", upstream: "home" }]);
    picker.set("codex/gpt-test");
    picker.open();
    const button = () => doc.document.querySelector(".mp-account");
    assert.equal(button(), null);
    picker.setAccounts(rows);
    await settle();
    assert.equal(button(), null);
    ready = true;
    picker.set("codex/gpt-test");
    await settle();
    const first = button();
    assert.ok(first);
    assert.match(doc.document.querySelector(".mp-account-note")?.textContent || "", /Next turn · Work/);
    const count = previews;
    picker.setAccounts(rows.slice());
    await settle();
    assert.equal(button(), first);
    assert.equal(previews, count);
    picker.setAccounts(rows.map((/** @type {any} */ r) => ({ ...r, priority: { ...r.priority, payment: { billing: "extra" } } })));
    await settle();
    assert.equal(previews, count + 1);
    picker.setAccounts([]);
    await settle();
    assert.equal(button(), null);
    picker.setAccounts(rows);
    await settle();
    assert.ok(button());
    doc.document.querySelector(".mp-row")?.dispatch("click");
  });

  test("reviewing a paused Codex turn after changing agents opens only the Codex order", async (t) => {
    const element = g.HTMLElement;
    g.HTMLElement = doc.document.body.constructor;
    t.after(() => { if (element) g.HTMLElement = element; else delete g.HTMLElement; });
    const picker = createModelSelect({ accountChoice: () => ({
      session: "s1", model: "claude/opus", automatic: "claude-code", save: async () => assert.fail("changed chat settings"),
    }) });
    picker.setAccounts(/** @type {any} */ ([["codex", "Codex"], ["claude-code", "Claude"]].map(([agent, label]) => ({
      agent, agentName: label, upstream: agent, label, priority: { policy: { order: [agent] }, failover: true },
    }))));
    picker.setModels([{ id: "claude/opus", upstream: "claude-code" }]);
    picker.set("claude/opus");
    picker.openAccounts("codex");
    await settle();
    const sheet = doc.document.querySelector(".acl-sheet");
    assert.ok(sheet);
    assert.match(sheet.textContent, /Codex account order/);
    assert.doesNotMatch(sheet.textContent, /Claude|This chat only/);
    assert.equal(picker.name(), "claude/opus");
    sheet.querySelector(".zc-dialog-x")?.dispatch("click");
    await settle();
  });

  test("the picker names the current, next and backup accounts and opens the order for this chat", async (t) => {
    const element = g.HTMLElement;
    g.HTMLElement = doc.document.body.constructor;
    t.after(() => { if (element) g.HTMLElement = element; else delete g.HTMLElement; });
    const writes = /** @type {any[]} */ ([]);
    const picker = createModelSelect({ accountChoice: () => ({
      session: "s1", model: "codex/gpt-test", automatic: "codex",
      save: async (...args) => { writes.push(args); return true; },
    }) });
    const policy = { order: ["work", "home"] };
    picker.setAccounts(/** @type {any} */ (["home", "work"].map((upstream) => ({
      upstream, agent: "codex", agentName: "Codex", label: upstream === "home" ? "Personal" : "Work",
      priority: { policy, failover: true, askHandoff: true },
    }))));
    picker.setModels([{ id: "codex/gpt-test", upstream: "home" }]);
    picker.set("codex/gpt-test");
    picker.open();
    await settle();
    const find = (/** @type {string} */ sel) => /** @type {any} */ (doc.document.querySelector(sel));
    assert.match(find(".mp-account-note")?.textContent, /Current · Personal.*Next turn · Work.*Backup · Personal/);
    find(".mp-account").dispatch("click");
    await settle();
    assert.ok(find(".acl-sheet .acl-grip"));
    assert.match(find(".acl-result").textContent, /Next turn · Work/);
    assert.equal(writes.length, 0);
    const manual = doc.document.querySelectorAll(".zc-dialog-foot button").find((b) => b.textContent === "Use manual");
    assert.ok(manual);
    manual.dispatch("click");
    await settle();
    assert.deepEqual(writes, [[null, false, policy]]);
    assert.equal(find(".acl-sheet"), null);
  });

  // (fails before: yes — the picker opened only on the model in force, and had no word for what its search finds)
  test("the picker says whether words find a model, and opens on them, their first match highlighted; closed, the focus goes back", () => {
    /** @type {string[]} */
    const picked = [];
    const sel = createModelSelect({ onChange: (name) => picked.push(name) });
    sel.setModels(MODELS);
    sel.set("claude-opus-5-5");
    assert.equal(sel.matches("glm"), true);
    assert.equal(sel.matches("OPUS"), true);
    assert.equal(sel.matches("nothing-like-it"), false);
    assert.equal(sel.matches(""), false);
    let closed = 0;
    sel.open("glm", { onClose: () => { closed++; } });
    const search = /** @type {any} */ (doc.document.querySelector(".mp-search-input"));
    assert.equal(search?.value, "glm", "its words already in the search");
    const hi = /** @type {any[]} */ (doc.document.querySelectorAll(".mp-row")).filter((r) => r.classList.contains("is-hi"));
    assert.equal(hi.length, 1);
    assert.match(String(hi[0].getAttribute("title")), /glm-5\.3/, "the first match, not the model in force");
    hi[0].dispatch("click");
    assert.deepEqual(picked, ["glm-5.3"]);
    assert.equal(closed, 1, "the box has the focus again");
  });
});

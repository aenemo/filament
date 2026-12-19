// @ts-check
// Orchestrators in the model picker, composer chip, session-start body, read-only mode chip, and Agents gear sheet.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDirs } from "./helpers/wait.js";
import { createConfigStore } from "../src/services/config/store.js";
import { MemoryService } from "../src/services/memory/index.js";
import { sidecar } from "../src/adapters/sidecar/index.js";
import { createSessions } from "../src/app/sessions/service.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { fakeDrawIn, fakeH, textOf } from "./helpers/fake-dom.js";
import { CUSTOM_SOURCE, ORCH_SOURCE, chipLabelOf, createModelSelect, orchestratorFacts } from "../src/ui/harness/composer/model.js";
import { createModeSwitch } from "../src/ui/harness/composer/mode.js";
import { sessionStartBody } from "../src/ui/harness/session-start.js";
import { seatsFoot, seatsFrom } from "../src/ui/harness/lib/side.js";
import { closeOverlays } from "../src/ui/harness/lib/ui.js";
import { tagOf } from "../src/ui/harness/lib/agent-cards.js";
import { clearChange, orchestratorPins, pickChange } from "../src/ui/harness/lib/meta-switch.js";
import { runOnStart } from "../src/ui/harness/lib/run-on.js";
import { runsOnLines } from "../src/ui/harness/widgets/runs-on.js";
import { viewSettingsOf } from "../src/ui/harness/view-settings.js";
import { mayWidget } from "../src/ui/harness/widgets/overview-setup.js";
import { featureTile } from "../src/ui/harness/widgets/frame.js";

const MODELS = [
  { id: "claude-opus-4-6", upstream: "anthropic", upstreamName: "Anthropic" },
  { id: "claude-sonnet-4-6", upstream: "anthropic", upstreamName: "Anthropic" },
  { id: "llama-3.3-70b", upstream: "meta", upstreamName: "Meta" },
];

const ORCHESTRATORS = [
  {
    tag: "orchestrator",
    name: "Orchestrator",
    goodFor: "Plans complex work and delegates to parallel workers",
    may: "edit",
    meta: true,
    models: ["claude-opus-4-6", "claude-sonnet-4-6"],
    efforts: { "claude-opus-4-6": "high" },
    workers: { models: ["claude-sonnet-4-6"], efforts: {}, parallelize: true },
  },
  {
    tag: "bughunter",
    name: "Bug Hunter",
    goodFor: "Read-only parallel bug hunt and verification",
    may: "read",
    meta: true,
    models: [],
    efforts: {},
    workers: { models: [], efforts: {}, parallelize: true },
  },
];

const CUSTOM = [
  { tag: "product", name: "Product", goodFor: "Weighs what to build", may: "read", meta: false, models: [] },
  { tag: "reviewer", name: "Reviewer", goodFor: "Reviews a change", may: "read", meta: false, models: ["claude-sonnet-4-6"] },
];

describe("Orchestrator model picker, chip, and mid-chat helpers", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  before(() => { doc = stubDocument(); });
  after(() => { doc.restore(); });

  test("orchestratorFacts summarizes backing priority list, effort, read-only, parallel workers, and worker models", () => {
    const f1 = orchestratorFacts(ORCHESTRATORS[0]);
    assert.deepEqual(f1.map((x) => x.text), ["Claude Opus 4.6 · High +1", "Parallel workers", "Workers: Claude Sonnet 4.6"]);
    const f2 = orchestratorFacts(ORCHESTRATORS[1]);
    // One that only reads runs no parallel editing workers, its switch on or not (the review of 12-07).
    assert.deepEqual(f2.map((x) => x.text), ["Current model", "Read-only"]);
  });

  test("chipLabelOf formats <Orchestrator> · <Backing> when active, else backing alone", () => {
    assert.equal(chipLabelOf({ name: "Orchestrator", tag: "orchestrator" }, "Claude Opus 4.6", "Choose a model"), "Orchestrator · Claude Opus 4.6");
    assert.equal(chipLabelOf({ name: "Bug Hunter", tag: "bughunter" }, "", "Choose a model"), "Bug Hunter");
    assert.equal(chipLabelOf(null, "Claude Opus 4.6", "Choose a model"), "Claude Opus 4.6");
    assert.equal(chipLabelOf(null, "", "Choose a model"), "Choose a model");
  });

  // Closed as the page closes them: a picker opened again on a chip whose popover still stands closes it (toggle).
  const clearPopovers = () => {
    closeOverlays();
    doc.document.body.replaceChildren();
  };

  test("Orchestrators tab is strictly opt-in (excluded from Settings/Library/worker pickers by default)", () => {
    clearPopovers();
    const plain = createModelSelect({ onChange: () => {} });
    plain.setModels(MODELS);
    plain.setOrchestrators(ORCHESTRATORS);
    plain.setMeta("orchestrator");
    plain.set("claude-opus-4-6");
    assert.equal(plain.el.querySelector(".model-name")?.textContent, "Claude Opus 4.6", "plain picker never shows orchestrator prefix");
    assert.equal(plain.el.classList.contains("is-meta"), false);
    assert.equal(plain.matches("orchestrator"), false, "plain picker search never matches orchestrators");
    plain.open();
    const pop = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.ok(pop, "popover opened");
    const tabKeys = pop.querySelectorAll(".mp-source").map((/** @type {any} */ t) => t.getAttribute("data-key"));
    assert.equal(tabKeys.includes(ORCH_SOURCE), false, "no Orchestrators tab in plain pickers");
    assert.equal(pop.querySelector(".mp-orch-banner"), null, "no active-orchestrator banner in plain pickers");
    clearPopovers();
  });

  test("opt-in picker shows Orchestrators tab (not 'Meta'), <Orchestrator> · <Backing> chip, active banner, and keeps orchestrator when switching backing model", () => {
    clearPopovers();
    /** @type {any[]} */
    const pickedModels = [];
    /** @type {any[]} */
    const pickedMetas = [];
    let cleared = 0;
    let openedWorkers = 0;

    const sel = createModelSelect({
      includeOrchestrators: true,
      onPick: (f) => pickedModels.push(f.id),
      onPickMeta: (c) => pickedMetas.push(c.tag),
      onClearMeta: () => { cleared++; },
      onOpenWorkers: () => { openedWorkers++; },
    });
    sel.setModels(MODELS);
    sel.setOrchestrators(ORCHESTRATORS);
    sel.set("claude-opus-4-6");
    sel.setMeta("bughunter");

    assert.equal(sel.el.querySelector(".model-name")?.textContent, "Bug Hunter · Claude Opus 4.6");
    assert.equal(sel.el.classList.contains("is-meta"), true);
    assert.match(sel.el.title, /Orchestrator: Bug Hunter \(Read-only\)/);
    assert.match(sel.el.title, /Backing: claude-opus-4-6/);
    assert.equal(sel.matches("bug hunter"), true);
    assert.equal(sel.matches("orchestrator"), true);

    // Open picker: Orchestrators tab appears first, named "Orchestrators" alongside Meta (Llama) without clashing.
    sel.open();
    const pop = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.ok(pop);
    const tabs = pop.querySelectorAll(".mp-source").map((/** @type {any} */ t) => [t.getAttribute("data-key"), t.querySelector(".mp-source-name")?.textContent]);
    assert.deepEqual(tabs, [[ORCH_SOURCE, "Orchestrators"], ["anthropic", "Anthropic"], ["meta", "Meta"]]);

    // Active-orchestrator banner shows Read-only pill + Workers… + Standard agent buttons.
    const banner = pop.querySelector(".mp-orch-banner");
    assert.ok(banner, "active orchestrator banner shown");
    assert.equal(banner.querySelector(".mp-orch-name")?.textContent, "Bug Hunter");
    assert.equal(banner.querySelector(".mp-orch-pill")?.textContent, "Read-only");
    assert.match(banner.querySelector(".mp-orch-sub")?.textContent || "", /switches only the backing model/);

    // Picking a plain model while an orchestrator is active calls onPick and does NOT clear the orchestrator.
    const sonnetRow = pop.querySelector('[data-key="row:anthropic:claude-sonnet-4-6"]');
    assert.ok(sonnetRow);
    sonnetRow.click();
    assert.deepEqual(pickedModels, ["claude-sonnet-4-6"]);
    assert.equal(cleared, 0, "picking a backing model keeps the active orchestrator");

    // Reopen and switch to the Orchestrators tab, then pick Orchestrator.
    clearPopovers();
    sel.open();
    const pop2 = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    const orchTab = pop2.querySelector(`[data-key="${ORCH_SOURCE}"]`);
    orchTab.click();
    const orchRows = pop2.querySelectorAll(".mp-row.is-orch").map((/** @type {any} */ r) => r.getAttribute("data-key"));
    assert.deepEqual(orchRows, ["orch:orchestrator", "orch:bughunter"]);
    pop2.querySelector('[data-key="orch:orchestrator"]').click();
    assert.deepEqual(pickedMetas, ["orchestrator"]);

    // Banner buttons fire onOpenWorkers and onClearMeta.
    clearPopovers();
    sel.open();
    const pop3 = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    const btns = pop3.querySelectorAll(".mp-orch-btn");
    assert.deepEqual(btns.map((/** @type {any} */ b) => b.textContent), ["Workers…", "Standard agent"]);
    btns[0].click();
    assert.equal(openedWorkers, 1);

    clearPopovers();
    sel.open();
    const pop4 = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    pop4.querySelectorAll(".mp-orch-btn")[1].click();
    assert.equal(cleared, 1);

    // Search "meta" finds only Meta/Llama models, NOT orchestrators; search "bug hunter" finds Bug Hunter.
    clearPopovers();
    sel.open("meta");
    const pop5 = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.deepEqual(pop5.querySelectorAll(".mp-row").map((/** @type {any} */ r) => r.getAttribute("data-key")), ["row:meta:llama-3.3-70b"]);

    clearPopovers();
    sel.open("bug hunter");
    const pop6 = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.deepEqual(pop6.querySelectorAll(".mp-row").map((/** @type {any} */ r) => r.getAttribute("data-key")), ["orch:bughunter"]);
    clearPopovers();
  });

  test("with no real models connected, Orchestrators tab stays hidden and empty state offers Connect a model", () => {
    clearPopovers();
    const sel = createModelSelect({ includeOrchestrators: true });
    sel.setModels([]);
    sel.setOrchestrators(ORCHESTRATORS);
    assert.equal(sel.matches("orchestrator"), false, "no orchestrator offered before any real model exists");
    sel.open();
    const pop = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.equal(pop.querySelectorAll(".mp-source").length, 0);
    assert.match(pop.querySelector(".mp-empty")?.textContent || "", /No models yet/);
    clearPopovers();
  });

  test("sessionStartBody carries model.meta and leaves model empty when orchestrator pins backing models without manual override", () => {
    const pinned = sessionStartBody({ meta: "orchestrator", metaPinsModel: true, backingTouched: false }, "C:/p", "claude-opus-4-6");
    assert.equal(pinned.model, "", "passes empty top-level model so server withMetaBacking resolves card.models dynamically");
    assert.deepEqual(pinned.settings, { model: { meta: "orchestrator" } });

    const overridden = sessionStartBody({ meta: "orchestrator", metaPinsModel: true, backingTouched: true }, "C:/p", "claude-sonnet-4-6");
    assert.equal(overridden.model, "claude-sonnet-4-6");
    assert.deepEqual(overridden.settings, { model: { meta: "orchestrator" } });

    const currentBacking = sessionStartBody({ meta: "bughunter", metaPinsModel: false }, "C:/p", "claude-opus-4-6");
    assert.equal(currentBacking.model, "claude-opus-4-6");
    assert.deepEqual(currentBacking.settings, { model: { meta: "bughunter" } });
  });

  test("mode switch shows read-only indicator for read-only orchestrators while preserving chat mode", () => {
    const sw = createModeSwitch({}, { h: /** @type {any} */ (fakeH), drawIn: (p, kids) => p.replaceChildren(...kids) });
    const el = /** @type {any} */ (sw.el);
    sw.set("auto");
    assert.equal(el.attrs["data-mode"], "auto");
    sw.setReading({ name: "Bug Hunter", kind: "orchestrator" });
    assert.equal(el.attrs["data-mode"], "read-only");
    assert.equal(textOf(el), "Read-only");
    assert.match(el.title, /Bug Hunter is read-only/);
    assert.match(el.title, /Full access/);
    assert.equal(sw.mode(), "auto", "underlying chat permission mode is preserved");
    sw.setReading(null);
    assert.equal(el.attrs["data-mode"], "auto");
  });

  test("seatsFrom and seatsFoot show orchestrator-aware all-workers override wording", () => {
    const def = seatsFrom("default", "Orchestrator");
    assert.deepEqual([def.tag, def.own], ["Orchestrator", false]);
    assert.match(`${def.lead}${def.tail}`, /Using Orchestrator's worker settings/);

    const ov = seatsFrom("session", "Orchestrator");
    assert.deepEqual([ov.tag, ov.own], ["Override", true]);
    assert.match(`${ov.lead}${ov.tail}`, /Overrides all workers in this chat.*ahead of Orchestrator's worker models/);

    const foot = seatsFoot({ rows: [], source: "default", main: "claude-opus-4-6", meta: { tag: "orchestrator", name: "Orchestrator" } }, null);
    assert.equal(foot?.whose, "Orchestrator");
  });

  test("the list's foot under an orchestrator shows the makers of its worker models, and the chat's own list over them", () => {
    const meta = { tag: "orchestrator", name: "Orchestrator", models: ["glm-5"] };
    const makers = (/** @type {any} */ pool) => seatsFoot(pool, null)?.makers.map((m) => m.key);
    assert.deepEqual(makers({ rows: [{ model: "" }], source: "default", main: "claude-opus-4-6", meta }), ["zhipu"], "its worker models, not the backing model");
    assert.deepEqual(makers({ rows: [{ model: "claude-sonnet-4-6" }], source: "session", main: "claude-opus-4-6", meta }), ["anthropic"], "the chat's own list comes first");
    assert.deepEqual(makers({ rows: [{ model: "" }], source: "default", main: "claude-opus-4-6", meta: { ...meta, models: [] } }), ["anthropic"], "none of its own: the backing model");
  });

  test("a model's name searched and Enter picks the model, never an orchestrator that runs on it", () => {
    clearPopovers();
    /** @type {string[]} */
    const picked = [];
    /** @type {string[]} */
    const metas = [];
    const sel = createModelSelect({ includeOrchestrators: true, onPick: (f) => picked.push(f.id), onPickMeta: (c) => metas.push(c.tag) });
    sel.setModels(MODELS);
    sel.setOrchestrators(ORCHESTRATORS);
    sel.set("claude-sonnet-4-6");
    sel.open("opus");
    const pop = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    const keys = pop.querySelectorAll(".mp-row").map((/** @type {any} */ r) => r.getAttribute("data-key"));
    assert.deepEqual(keys, ["row:anthropic:claude-opus-4-6", "orch:orchestrator"], "the orchestrator backed by Opus is found, after the model");
    const input = pop.querySelector(".mp-search-input");
    input.dispatch("keydown", { key: "Enter" });
    assert.deepEqual([picked, metas], [["claude-opus-4-6"], []]);
    clearPopovers();
  });

  test("a chip whose model is in no family opens on a source of models, not on Orchestrators", () => {
    clearPopovers();
    const sel = createModelSelect({ includeOrchestrators: true });
    sel.setModels(MODELS);
    sel.setOrchestrators(ORCHESTRATORS);
    sel.set("some-alias");
    sel.open();
    const pop = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.equal(pop.querySelector(".mp-source.is-on")?.getAttribute("data-key"), "anthropic");
    clearPopovers();
  });

  test("a tag written another way names the same orchestrator, and one gone from Library reads only", () => {
    assert.equal(tagOf(" @BugHunter "), "bughunter");
    const sel = createModelSelect({ includeOrchestrators: true });
    sel.setModels(MODELS);
    sel.setOrchestrators(ORCHESTRATORS);
    sel.set("claude-opus-4-6");
    sel.setMeta("@BugHunter");
    assert.equal(sel.meta(), "bughunter");
    assert.equal(sel.el.querySelector(".model-name")?.textContent, "Bug Hunter · Claude Opus 4.6");
    assert.match(sel.el.title, /Read-only/);
    sel.setMeta("gone");
    assert.match(sel.el.title, /gone \(not in Library\) \(Read-only\)/, "a tag no card holds, the list read: read-only, as the server holds it");
    sel.setOrchestrators([], false);
    assert.doesNotMatch(sel.el.title, /Read-only/, "the list not read yet: the tag alone, nothing said of it");
  });

  // (fails before: yes — the picker had no Custom tab, and a worker card the chat ran as read as an orchestrator)
  test("the Custom tab lists worker cards after Orchestrators; one the chat runs as reads as a Custom agent, never Read-only, with no Workers…", () => {
    clearPopovers();
    /** @type {string[]} */
    const metas = [];
    const sel = createModelSelect({ includeOrchestrators: true, onPickMeta: (c) => metas.push(c.tag), onClearMeta: () => {}, onOpenWorkers: () => {} });
    sel.setModels(MODELS);
    sel.setOrchestrators(ORCHESTRATORS);
    sel.setCustom([...CUSTOM, ORCHESTRATORS[0]]);
    sel.set("claude-opus-4-6");
    sel.setMeta("reviewer");
    assert.equal(sel.el.querySelector(".model-name")?.textContent, "Reviewer · Claude Opus 4.6");
    assert.match(sel.el.title, /^Custom agent: Reviewer$/m);
    assert.doesNotMatch(sel.el.title, /Read-only|Orchestrator:/, "its card's level holds nothing: the chat's mode decides");
    assert.deepEqual(orchestratorFacts(CUSTOM[1]).map((x) => x.text), ["Claude Sonnet 4.6"]);
    assert.equal(sel.matches("custom agent"), true);

    sel.open();
    const pop = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    const tabs = pop.querySelectorAll(".mp-source").map((/** @type {any} */ t) => [t.getAttribute("data-key"), t.querySelector(".mp-source-name")?.textContent]);
    assert.deepEqual(tabs, [[ORCH_SOURCE, "Orchestrators"], [CUSTOM_SOURCE, "Custom"], ["anthropic", "Anthropic"], ["meta", "Meta"]]);
    const banner = pop.querySelector(".mp-orch-banner");
    assert.equal(banner.getAttribute("aria-label"), "Active agent");
    assert.equal(banner.querySelector(".mp-orch-pill"), null);
    assert.deepEqual(banner.querySelectorAll(".mp-orch-btn").map((/** @type {any} */ b) => b.textContent), ["Standard agent"], "its sub-agents are the chat's own: no Workers…");
    pop.querySelector(`[data-key="${CUSTOM_SOURCE}"]`).click();
    assert.deepEqual(pop.querySelectorAll(".mp-row.is-orch").map((/** @type {any} */ r) => r.getAttribute("data-key")), ["orch:product", "orch:reviewer"], "an orchestrator handed in is never Custom");
    pop.querySelector('[data-key="orch:product"]').click();
    assert.deepEqual(metas, ["product"]);

    clearPopovers();
    sel.open("reviewer");
    const found = /** @type {any} */ (doc.document.querySelector(".is-model-picker"));
    assert.deepEqual(found.querySelectorAll(".mp-group").map((/** @type {any} */ g) => g.textContent), ["Custom"]);
    assert.deepEqual(found.querySelectorAll(".mp-row").map((/** @type {any} */ r) => r.getAttribute("data-key")), ["orch:reviewer"]);

    // Its model in no family: the picker opens on Custom, where the card it runs as is.
    clearPopovers();
    sel.set("some-alias");
    sel.open();
    assert.equal(/** @type {any} */ (doc.document.querySelector(".is-model-picker")).querySelector(".mp-source.is-on")?.getAttribute("data-key"), CUSTOM_SOURCE);
    clearPopovers();

    const plain = createModelSelect({ onChange: () => {} });
    plain.setModels(MODELS);
    plain.setCustom(CUSTOM);
    assert.equal(plain.matches("reviewer"), false, "a plain picker offers no Custom agent");
  });

  test("picking an orchestrator on a live chat hands its backing to the card's list, or keeps what the chat runs on", () => {
    const fromOrch = { effective: { model: { name: "claude-opus-4-6", effort: "high" } }, sources: { "model.name": "orchestrator", "model.effort": "orchestrator" } };
    const own = { effective: { model: { name: "claude-opus-4-6", effort: "low" } }, sources: { "model.name": "session", "model.effort": "session" } };
    assert.deepEqual(pickChange(ORCHESTRATORS[0], own), { patch: { model: { meta: "orchestrator" } }, unset: ["model.name", "model.effort"] }, "its own list and efforts apply");
    assert.deepEqual(pickChange({ ...ORCHESTRATORS[0], efforts: {} }, own), { patch: { model: { meta: "orchestrator" } }, unset: ["model.name"] }, "no efforts of its own: the chat's effort stays");
    assert.deepEqual(pickChange(ORCHESTRATORS[1], fromOrch), { patch: { model: { meta: "bughunter", name: "claude-opus-4-6", effort: "high" } } }, "none of its own: the model and effort the orchestrator before supplied are pinned");
    assert.deepEqual(pickChange(ORCHESTRATORS[1], own), { patch: { model: { meta: "bughunter" } } }, "the chat's own model and effort stand already");
    assert.deepEqual(pickChange({ tag: "@BugHunter" }, own).patch.model.meta, "bughunter");
  });

  test("Standard agent keeps the model and the effort the chat ran on, each on its own", () => {
    assert.deepEqual(clearChange({ effective: { model: { name: "m", effort: "high" } }, sources: { "model.name": "orchestrator", "model.effort": "orchestrator" } }), { patch: { model: { name: "m", effort: "high" } }, unset: ["model.meta"] });
    assert.deepEqual(clearChange({ effective: { model: { name: "m", effort: "high" } }, sources: { "model.name": "session", "model.effort": "orchestrator" } }), { patch: { model: { effort: "high" } }, unset: ["model.meta"] }, "a pinned model with the orchestrator's effort keeps that effort");
    assert.deepEqual(clearChange({ effective: { model: { name: "m", effort: "low" } }, sources: { "model.name": "session", "model.effort": "session" } }), { unset: ["model.meta"] });
    assert.deepEqual(orchestratorPins(null), {});
    // A model pinned keeps the chat's Fallback order: no write names it.
    const ordered = { effective: { model: { name: "m", fallbackOrder: true } }, sources: { "model.name": "orchestrator" } };
    assert.deepEqual(clearChange(ordered).patch?.model, { name: "m" });
    assert.deepEqual(pickChange({ tag: "read" }, ordered).patch.model, { meta: "read", name: "m" });
    assert.deepEqual(pickChange({ tag: "build", models: ["other"] }, ordered), { patch: { model: { meta: "build" } }, unset: ["model.name"] });
  });

  test("Run on refuses a held orchestrator in words, never starting a standard agent there", () => {
    const refused = runOnStart({ meta: "bughunter" }, "/w/r");
    assert.ok("words" in refused);
    assert.match(refused.words, /an orchestrator or a Custom agent is picked for it: pick Standard agent/);
    assert.ok("words" in runOnStart({ held: { "model.meta": "orchestrator" } }, "/w/r"), "held by the Start board too");
    assert.deepEqual(runOnStart({}, "/w/r"), { folder: "/w/r", mode: "" });
  });

  test("Who runs on what reads a one-row list with an effort as the chat's own, as the server does", () => {
    // Nothing below the chat list (no orchestrator, a card with no models of its own): only there do the rules part.
    const scout = { tag: "scout", name: "Scout", models: [] };
    const io = (/** @type {any} */ everyone) => ({
      cards: () => [scout], teams: () => [], byCard: () => null, byTeam: () => null, setByCard: () => {}, setByTeam: () => {},
      everyone: () => everyone, main: () => "claude-opus-4-6", models: () => [], ownList: () => true,
    });
    const whose = (/** @type {any} */ everyone) => runsOnLines(io(everyone)).find((l) => l.key === "scout")?.whose;
    assert.equal(whose([{ model: "", effort: "high" }]), "chatPool", "an effort of its own makes it the chat's list");
    assert.notEqual(whose([{ model: "" }]), "chatPool", "bare, nothing lower: everyone else's, the main agent's model");
  });

  test("a chat pinned read-only says so in its mode chip whatever its orchestrator, and the view keeps the pin", () => {
    assert.equal(viewSettingsOf({ readOnlyPinned: true }).readOnlyPinned, true);
    assert.equal(viewSettingsOf({}).readOnlyPinned, false);
    const sw = createModeSwitch({}, { h: /** @type {any} */ (fakeH), drawIn: (p, kids) => p.replaceChildren(...kids) });
    const el = /** @type {any} */ (sw.el);
    sw.set("edit");
    sw.setReading({ name: "This chat", kind: "pinned" });
    assert.equal(el.attrs["data-mode"], "read-only");
    assert.match(el.title, /started read-only in a folder it shares/);
    assert.doesNotMatch(el.title, /applies again/, "no switch lifts it");
  });

  // (fails before: yes — Teams went with the fact Overview said of a team that changes no file, and nothing said it of a
  // read-only orchestrator or a pinned chat: the tile read "Edit automatically" while the chat only read)
  test("Overview's What it may do says what holds the chat to reading as the mode chip does: under its title, and in what its press is called", () => {
    /** @param {{ name: string, kind: "orchestrator" | "pinned" } | null} reading */
    const tileOf = (reading) => {
      const view = { settings: { effective: { loop: { permissions: "edit" }, model: { name: "m-1" } }, flat: { "loop.permissions": "edit", "model.name": "m-1" }, sources: { "loop.permissions": "session" } } };
      /** @type {any} */
      const ctx = { view: () => view, live: () => ({ streaming: false }), write: () => {}, openSetup: () => {}, accounts: { session: () => null }, reading: () => reading };
      const spec = mayWidget(ctx);
      const tile = /** @type {any} */ (featureTile(spec, { h: /** @type {any} */ (fakeH), drawIn: fakeDrawIn }, { size: "M" }).el);
      return { state: spec.state(), sub: textOf(tile.querySelector(".ov-tile-sub")), press: tile.querySelector(".ov-tile-open").attrs["aria-label"] };
    };
    assert.deepEqual(tileOf({ name: "Bug Hunter", kind: "orchestrator" }), {
      state: "Edit automatically · only reads while it runs as Bug Hunter",
      sub: "only reads while it runs as Bug Hunter",
      press: "What it may do: Edit automatically · only reads while it runs as Bug Hunter — change it",
    });
    assert.equal(tileOf({ name: "This chat", kind: "pinned" }).state, "Edit automatically · only reads: it started read-only in a folder it shares");
    assert.deepEqual(tileOf(null), { state: "Edit automatically", sub: "", press: "What it may do: Edit automatically — change it" }, "nothing holds it: the chat's mode alone");
    // One rule on the page: the chip and the tile read the same `readingOf`.
    const app = readFileSync("src/ui/harness/app.js", "utf8");
    assert.match(app, /composer\.setReading\(readingOf\(chat\)\);/);
    assert.match(app, /\n {2}reading: \(\) => readingOf\(sessionChat\(\)\),\n/);
  });
});

describe("the session's settings answer says a chat pinned read-only", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-orch-pin-"));
  const folder = mkdtempSync(join(dir, "project-"));
  const config = createConfigStore({ dataDir: dir });
  const memory = new MemoryService(/** @type {any} */ ({ sidecar, getConfig: config.get, dataDir: dir, log: () => {}, selfBase: () => "http://127.0.0.1:20399", getModelNames: () => ["cheap"] }));
  memory.start();
  const sessions = createSessions(/** @type {any} */ ({ memory, config, pipeline: { handle() {} }, ops: { record: () => {}, list: () => [] }, log: () => {}, forkSession: async () => ({}), mcpTests: new Map() }));

  after(async () => {
    await memory.shutdown();
    await removeDirs(dir);
  });

  test("a read-only orchestrator's thread or flow box (meta.readOnlyMeta) is said in the answer and in a write's", () => {
    const chat = sessions.create({ cwd: folder, model: "cheap" });
    assert.equal(sessions.settingsOf(chat.id).readOnlyPinned, false);
    /** @type {any} */ (memory.archive).mergeMeta(chat.id, { readOnlyMeta: true });
    assert.equal(sessions.settingsOf(chat.id).readOnlyPinned, true);
    const wrote = sessions.patchSettings(chat.id, { patch: { model: { effort: "low" } } });
    assert.equal(wrote.readOnlyPinned, true, "a write's answer carries it, as viewSettingsOf reads every answer");
  });
});

// @ts-check
// Whose model a chat or a sub-agent runs on, as the left bar and Now show it (ui-marks, the owner's design of 12-01): the
// server keeps what a chat's newest turn ran on in its meta and sends it with the sessions list (core/turn-facts.js
// `ranOnOf`, memory/index.js `turnFactsAdd`, brain.js `ranOnRow`); the page reads the maker of the model the agent said
// answered, else of the model sent, else of the agent itself (lib/makers.js), and draws its vendored mark — its ring
// while it works, one badge in its corner.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ranOnOf } from "../src/core/turn-facts.js";
import { MemoryService } from "../src/memory-service.js";
import { MARKS } from "../src/ui/harness/vendor/makers/marks.mjs";
import { VENDORS, vendorOf } from "../src/ui/harness/lib/families.js";
import { poolFamilies } from "../src/ui/harness/lib/pool.js";
import { makerGlyph, makerMark, makerNamed, makerOf, makerTile, makerWords, onKey, runOn, subagentOn } from "../src/ui/harness/lib/makers.js";
import { readDesk, readDeskChats } from "../src/ui/harness/lib/desk.js";
import { nowRows } from "../src/ui/harness/lib/now.js";
import { ICONS } from "../src/ui/harness/lib/icons.js";
import { createModelSelect, familyOn, modelTile } from "../src/ui/harness/composer/model.js";
import { fakeH } from "./helpers/fake-dom.js";
import { stubDocument } from "./helpers/dom-stub.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const mk = /** @type {any} */ (fakeH);

// (fails before: yes — no record said what a chat's turn ran on, so its row could name no maker)
test("ranOnOf names what a turn's own request or its loop's round ran on, its agent's answer with it, and nothing of another's", () => {
  const agentTurn = { id: "r1", upstream: "claude-code-x", model: "claude-code-x/opus-xhigh", upstreamModel: "opus-xhigh", acp: { agentModel: "claude-opus-5-5", agent: "claude-code" } };
  assert.deepEqual(ranOnOf(agentTurn, { own: true }), { model: "opus-xhigh", upstream: "claude-code-x", agentModel: "claude-opus-5-5", agent: "claude-code" });
  // The native loop's own request names the loop; its round names the model that served it — a backup's where one did.
  assert.equal(ranOnOf({ id: "p", upstream: "agent-loop", model: "agent/claude-opus-5-5" }, { own: true }), null);
  assert.deepEqual(ranOnOf({ id: "round", upstream: "openrouter", model: "anthropic/claude-opus-5-5", upstreamModel: "anthropic/claude-opus-5-5" }, { round: true }), { model: "anthropic/claude-opus-5-5", upstream: "openrouter" });
  // A sub-agent's call, memory's own and Filament's own answer book on no turn of the chat's.
  assert.equal(ranOnOf(agentTurn, {}), null);
  assert.equal(ranOnOf({ ...agentTurn, memoryFor: "c1" }, { own: true }), null);
  assert.equal(ranOnOf({ id: "nothing" }, { own: true }), null, "a record that names neither model nor upstream says nothing");
});

describe("the sessions list says what each chat's newest turn ran on", () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-ranon-"));
  /** @type {MemoryService[]} */
  const services = [];
  after(async () => {
    for (const s of services) { try { await s.shutdown(); } catch {} }
    removeTreeSync(dir);
  });

  // (fails before: yes — the list's rows carried no `ranOn`)
  test("a finished turn's record keeps it in its chat's meta, newest last; a chat no turn has said so of names its model", () => {
    const folder = join(dir, "mem");
    // A coding agent's upstream and its route: what names the agent where nothing kept does.
    const cfg = { memory: { enabled: true, folder, privacy: { encryptArchive: false } }, upstreams: [{ id: "cx", name: "Codex", type: "codex" }], routes: [{ match: "cx/*", upstream: "cx", upstreamModel: "{1}", enabled: true }] };
    const s = new MemoryService({ getConfig: () => cfg, dataDir: dir, log: () => {} });
    services.push(s);
    s.start();
    const a = /** @type {any} */ (s.archive);
    const user = { role: "user", content: [{ type: "text", text: "go" }] };
    const ch = a.chainForKey("k-ran", { cwd: dir, client: "harness", model: "claude-code-x/opus-xhigh" });
    const quiet = a.chainForKey("k-quiet", { cwd: dir, client: "harness", model: "gpt-5.5" });
    const { turnId } = a.beginTurn(ch.id, { requestId: "t1", model: "claude-code-x/opus-xhigh", userMessage: user });
    a.beginTurn(quiet.id, { requestId: "q1", model: "gpt-5.5", userMessage: user });
    const rec = (/** @type {string} */ id, /** @type {any} */ over) => ({
      id, ts: new Date(1000).toISOString(), totalMs: 100, status: "ok", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, thinking: 0 },
      memory: { chain: ch.id, turnId }, ...over,
    });
    const first = rec("t1", { upstream: "claude-code-x", model: "claude-code-x/opus-xhigh", upstreamModel: "opus-xhigh", acp: { agentModel: "claude-opus-5-5", agent: "claude-code" } });
    // A backup taking the next turn over serves its own record: its model is the newest the chat ran on.
    const backup = rec("t2", { upstream: "codex-y", model: "codex-y/gpt-5.5", upstreamModel: "gpt-5.5", acp: { agent: "codex" } });
    // The ring the lineage walk reads (`records.byId`), as turn-facts.test.js hands it.
    /** @type {any} */ (s).records = { byId: new Map([[first.id, first], [backup.id, backup]]) };
    s.turnFactsAdd(first);
    const row = (/** @type {string} */ id) => s.sessions("", { limit: 10 }).find((/** @type {any} */ r) => r.id === id);
    assert.deepEqual(row(ch.id).ranOn, { model: "opus-xhigh", upstream: "claude-code-x", agentModel: "claude-opus-5-5", agent: "claude-code" });
    s.turnFactsAdd(backup);
    assert.deepEqual(row(ch.id).ranOn, { model: "gpt-5.5", upstream: "codex-y", agent: "codex" }, "the newest record's, the agent's model it no longer says gone");
    assert.deepEqual(row(quiet.id).ranOn, { model: "gpt-5.5" });
    // (fails before: yes — the review of 12-01: a chat on an agent's own model ("default") whose turn had not finished, or
    // whose kept record named no agent (a refusal before it answered), said no maker at all)
    const fresh = a.chainForKey("k-fresh", { cwd: dir, client: "harness", model: "cx/default" });
    a.beginTurn(fresh.id, { requestId: "f1", model: "cx/default", userMessage: user });
    assert.deepEqual(row(fresh.id).ranOn, { model: "cx/default", upstream: "cx", agent: "codex" }, "the agent its model's route goes to");
    const refused = rec("t3", { upstream: "cx", model: "cx/default", upstreamModel: "default", status: "error", error: "refused" });
    /** @type {any} */ (s).records.byId.set(refused.id, refused);
    s.turnFactsAdd(refused);
    assert.deepEqual(row(ch.id).ranOn, { model: "default", upstream: "cx", agent: "codex" }, "the agent its upstream is");
  });
});

// (fails before: yes — the page knew a model's maker by its id alone, and "default" read as Cursor's)
test("makerOf: the maker of the model the agent said answered, else of the model sent, else the agent's own; none known, a letter", () => {
  const key = (/** @type {any} */ on) => makerOf(on).key;
  assert.equal(key("claude-opus-5-5"), "anthropic");
  assert.equal(key({ model: "opus-xhigh", agentModel: "claude-opus-5-5", agent: "claude-code" }), "anthropic");
  assert.equal(key({ model: "default", agentModel: "gpt-5.5", agent: "claude-code" }), "openai", "the model that answered, whoever's agent ran it");
  assert.equal(key({ model: "claude-code-x/default", agent: "claude-code" }), "anthropic", "an agent that names no model, its own maker's");
  assert.equal(key({ model: "auto", agent: "cursor" }), "cursor");
  assert.equal(key({ model: "auto", agent: "antigravity-acp" }), "google", "auto is no model of Cursor's on another agent");
  assert.equal(key({ model: "<synthetic>", agent: "grok-build" }), "xai");
  assert.equal(key({ model: "mystery-9", agent: "claude-code" }), "other", "a model named and not known is claimed for no maker");
  const glm = makerOf({ model: "glm-5.3" });
  assert.deepEqual([glm.key, glm.name, glm.model], ["zhipu", "Z.ai", "GLM-5.3"], "GLM's mark is Z.ai's, and named so");
  const claude = makerOf("claude-opus-5-5");
  assert.deepEqual([claude.name, claude.hue, claude.letter, claude.paths], ["Anthropic", VENDORS.anthropic.hue, "A", MARKS.anthropic]);
  assert.equal(makerWords(claude), "Claude Opus 5.5 · Anthropic");
  const unknown = makerOf({ model: "auto", agent: "qoder" });
  assert.deepEqual([unknown.key, unknown.letter, unknown.paths, unknown.hue], ["other", "Q", null, VENDORS.other.hue], "an agent of no one maker's, its letter");
  assert.deepEqual([makerOf(null).letter, makerOf(null).name, makerWords(makerOf(null))], ["", "", ""], "nothing said, an empty frame");
  assert.equal(makerOf({ model: "mystery-9" }).letter, "M");
});

// (fails before: yes — lib/makers.js is new)
test("a mark wears its maker's glyph or letter, its ring while it works, one badge, and says them; Now's tile is the maker's hue", () => {
  const glyph = makerMark(mk, makerOf("gpt-5.5"), { run: true, title: "Codex is working on its own" });
  assert.equal(glyph.attrs.class, "mk run");
  assert.deepEqual([glyph.attrs["data-maker"], glyph.attrs["data-b"], glyph.attrs.role], ["openai", null, "img"]);
  assert.equal(glyph.attrs.title, "GPT-5.5 · OpenAI\nCodex is working on its own");
  assert.equal(glyph.attrs["aria-label"], "GPT-5.5 · OpenAI, working");
  assert.match(glyph.kids[0].attrs.html, /^<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M/);
  const waits = makerMark(mk, makerOf("claude-opus-5-5"), { badge: "needs" });
  assert.deepEqual([waits.attrs.class, waits.attrs["data-b"], waits.attrs.title], ["mk", "needs", "Claude Opus 5.5 · Anthropic\nwaits for you"]);
  const letter = makerMark(mk, makerOf({ model: "mystery-9" }), { small: true, badge: "done" });
  assert.deepEqual([letter.attrs.class, letter.attrs["data-b"], letter.kids[0].kids], ["mk sm ltr", "done", ["M"]]);
  // Nothing names a model: the chat's glyph, never an empty frame; Now keeps the row's own tile for it.
  const none = makerMark(mk, makerOf(null));
  assert.deepEqual([none.attrs.class, none.attrs["aria-label"], none.kids[0].attrs.html], ["mk", "model not known", ICONS.messageSquare]);
  assert.deepEqual([makerNamed(makerOf(null)), makerNamed(makerOf({ model: "mystery-9" })), makerNamed(makerOf("gpt-5.5"))], [false, true, true]);
  const tile = makerTile(mk, makerOf("gemini-3.1-pro"));
  assert.deepEqual([tile.attrs.class, tile.attrs.style, tile.attrs["data-maker"]], ["now-tile t-maker", `--tile:${VENDORS.google.hue}`, "google"]);
  const ltrTile = makerTile(mk, makerOf({ model: "mystery-9" }));
  assert.deepEqual([ltrTile.attrs.class, ltrTile.kids], ["now-tile t-maker ltr", ["M"]]);
  // A sub-agent's: the model its calls went to, its agent and that agent's answer.
  assert.deepEqual(subagentOn({ model: "sonnet", upstreamModel: "claude-sonnet-5-5", agent: "claude-code", agentModel: "claude-sonnet-5-5" }), { model: "claude-sonnet-5-5", agentModel: "claude-sonnet-5-5", agent: "claude-code" });
  assert.deepEqual(subagentOn({ model: "gpt-5.5" }), { model: "gpt-5.5" });
  assert.equal(onKey({ model: "a", agent: "b" }), "a||b|");
  assert.equal(onKey(null), "");
});

// (fails before: yes — the review of 12-01: a chat switched to another model wore the last turn's maker all through the
// turn that ran on the new one)
test("a turn at work wears what its run was sent to, its coding agent's maker where it names no model; a finished one, what its chat ran on", () => {
  assert.deepEqual(runOn({ meta: { chain: "c1", model: "default", agentKey: "claude-code", upstream: "cc" } }), { model: "default", agent: "claude-code", upstream: "cc" });
  assert.deepEqual(runOn({ meta: { chain: "c1", model: "gpt-5.5" } }), { model: "gpt-5.5" });
  assert.equal(runOn({ meta: { chain: "c1" } }), null);
  const turn = (/** @type {string} */ id, /** @type {string} */ chain, /** @type {any} */ meta, /** @type {any} */ over = {}) => ({ id, kind: "agent-turn", status: "running", startedAt: 1, endedAt: null, events: 1, meta: { chain, ...meta }, ...over });
  const g = nowRows({
    runs: [turn("r1", "c1", { model: "gpt-5.5" }), turn("r2", "c2", { model: "default", agentKey: "claude-code" }, { kind: "coding-agent" }), turn("r3", "c3", { model: "x" }, { status: "done", endedAt: 5 })],
    folds: new Map(), threads: new Map(), holders: new Map(), unread: new Set(["c3"]), now: 10,
    chats: (chain) => ({ title: chain, project: "p", when: 5, unread: chain === "c3", ranOn: { model: "claude-opus-5-5" } }),
  });
  const by = (/** @type {any[]} */ rows) => Object.fromEntries(rows.map((r) => [r.chain, makerOf(r.ranOn).key]));
  assert.deepEqual(by(g.works), { c1: "openai", c2: "anthropic" });
  assert.deepEqual(by(g.done), { c3: "anthropic" }, "its end's: what its chat says it ran on");
});

// (fails before: yes — no mark was vendored)
test("the vendored marks are path data alone, one for every maker the page knows, credited with their licence", () => {
  const makers = Object.keys(VENDORS).filter((k) => k !== "other");
  assert.deepEqual(Object.keys(MARKS).sort(), [...makers].sort());
  for (const [maker, paths] of Object.entries(MARKS)) {
    assert.ok(paths.length > 0, maker);
    for (const d of paths) assert.match(d, /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/, `${maker}'s path is commands and numbers`);
  }
  const here = new URL("../", import.meta.url);
  assert.match(readFileSync(new URL("src/ui/harness/vendor/makers/LICENSE", here), "utf8"), /^MIT License\n\nCopyright \(c\) 2023 LobeHub\n/);
  assert.match(readFileSync(new URL("THIRD_PARTY_NOTICES.md", here), "utf8"), /\| @lobehub\/icons-static-svg \| 1\.107\.0 \| src\/ui\/harness\/vendor\/makers\/marks\.mjs \| MIT \|/);
});

/** Claude's spark: the path data of @lobehub/icons-static-svg 1.107.0's claude.svg. */
const SPARK = "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z";

// (fails before: yes — Anthropic's mark was the "A\" letterform, which read like the letter in a frame of a maker
// Filament has no mark of)
test("Anthropic's mark is Claude's spark, one tone as every mark is: the row's in the bar, white on Anthropic's hue on a tile", async () => {
  assert.deepEqual(MARKS.anthropic, [SPARK]);
  const spark = `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="${SPARK}"/></svg>`;
  const mark = makerMark(mk, makerOf({ model: "default", agent: "claude-code" }), { small: true, run: true });
  assert.deepEqual([mark.attrs["data-maker"], mark.attrs.class, mark.kids[0].attrs.html], ["anthropic", "mk sm run", spark]);
  const tile = makerTile(mk, makerOf("claude-opus-5-5"));
  assert.deepEqual([tile.attrs.class, tile.attrs.style, tile.attrs.html], ["now-tile t-maker", `--tile:${VENDORS.anthropic.hue}`, spark]);
  // (fails before: no — no mark ever had a colour of its own: the module holds path data alone, filled in the current
  // colour, and a mark sets no style; this keeps Claude's, and every other, so)
  assert.deepEqual(Object.keys(await import("../src/ui/harness/vendor/makers/marks.mjs")), ["MARKS"], "the module holds the marks' paths and nothing else");
  assert.equal(mark.attrs.style ?? null, null, "a mark sets no colour of its own");
});

/** The spark as a tile sets it. */
const SPARK_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="${SPARK}"/></svg>`;
/** The first node under `n` wearing a class, on the fake DOM. @param {any} n @param {string} cls @returns {any} */
const classed = (n, cls) => {
  if (!n || typeof n !== "object") return null;
  if (String(n.attrs?.class || "").split(/\s+/).includes(cls)) return n;
  for (const k of n.kids || []) { const hit = classed(k, cls); if (hit) return hit; }
  return null;
};

// (fails before: yes — the model picker's rows, the composer's chip and the Changes pane's agents drew
// families.js `vendorOf`'s letter on the maker's hue: Claude Opus an "A" there and Claude's spark in the left bar;
// `makerGlyph` and `familyOn` are new)
test("a model's tile wears its maker's mark as the left bar does, white on its hue; its letter only where Filament has no mark", () => {
  const opus = modelTile("claude-opus-5-5", {}, mk);
  assert.deepEqual([opus.attrs.class, opus.attrs.style, opus.attrs["data-maker"], opus.attrs.html, opus.kids], ["mp-tile", `--tile:${VENDORS.anthropic.hue}`, "anthropic", SPARK_SVG, []]);
  const chip = modelTile("gpt-5.5", { size: "sm" }, mk);
  assert.deepEqual([chip.attrs.class, chip.attrs["data-maker"]], ["mp-tile is-sm", "openai"]);
  assert.match(chip.attrs.html, /^<svg viewBox="0 0 24 24" fill="currentColor" /, "one tone: the tile's white");
  const unknown = modelTile("mystery-9", { class: "chg-tile" }, mk);
  assert.deepEqual([unknown.attrs.class, unknown.attrs.style, unknown.attrs.html, unknown.kids], ["mp-tile chg-tile", `--tile:${VENDORS.other.hue}`, undefined, ["M"]], "a maker Filament has no mark of: its letter");
  // A coding agent's own model ("default") is its agent's maker's, the agent as its source's account says it.
  const accounts = /** @type {any[]} */ ([{ upstream: "cc", agent: "claude-code" }]);
  const ccDefault = { id: "cc/default", upstream: "cc" };
  assert.deepEqual(familyOn(ccDefault, accounts), { model: "cc/default", upstream: "cc", agent: "claude-code" });
  assert.equal(modelTile(familyOn(ccDefault, accounts), {}, mk).attrs.html, SPARK_SVG);
  assert.deepEqual(modelTile(familyOn(ccDefault, []), {}, mk).kids, ["C"], "its source's letter while no account says the agent");
  assert.equal(modelTile("cc/default", {}, mk).attrs.html, ICONS.bot, "nothing says whose: a coding agent's glyph, never an empty tile");
  // The one drawing every tile shares: the caller's class and hue kept, the maker's mark in it.
  const glyph = makerGlyph(mk, makerOf("claude-opus-5-5"), { class: "x-tile", style: "--tile:red" });
  assert.deepEqual([glyph.attrs.class, glyph.attrs.style, glyph.attrs["data-maker"], glyph.attrs.html], ["x-tile", "--tile:red", "anthropic", SPARK_SVG]);
});

// (fails before: yes — `VENDOR_IDS` read every "auto" and "default" as Cursor's, and the pool grouped by `vendorOf`
// alone: Claude Code's own model stood under Cursor, apart from Claude Opus)
test("a model's maker is one for its tile and its pool group: an agent's own model its agent's, never Cursor's by its name", () => {
  assert.deepEqual(["default", "auto", "cc/default", "cursor-auto", "composer-2.5", "cursor-gpt-5.5"].map((id) => vendorOf(id).key), ["other", "other", "other", "cursor", "cursor", "openai"], "a bare \"default\" or \"auto\" names no maker; Cursor's own ids still Cursor's");
  const agentOf = (/** @type {string} */ m) => (m.startsWith("cc/") ? "claude-code" : m.startsWith("cu/") ? "cursor" : null);
  const rows = /** @type {any[]} */ (["cc/default", "claude-opus-5-5", "cu/auto", "gpt-5.5"].map((model) => ({ model, seats: Infinity })));
  const groups = poolFamilies(rows, "", agentOf);
  assert.deepEqual(groups, [{ family: "anthropic", model: "cc/default" }, { family: "cursor", model: "cu/auto" }, { family: "openai", model: "gpt-5.5" }]);
  for (const g of groups) assert.equal(modelTile({ model: g.model, agent: agentOf(g.model) }, {}, mk).attrs["data-maker"], g.family, `${g.model}: its tile's maker is its group's`);
  assert.deepEqual(poolFamilies([rows[0]]), [{ family: "other:cc/default", model: "cc/default" }], "no agent known: a family of its own, not Cursor's");
});

describe("the composer's model chip and the model picker, on the stub document", () => {
  /** @type {ReturnType<typeof stubDocument>} */
  let doc;
  before(() => { doc = stubDocument(); });
  after(() => { doc.restore(); });
  /** A family as `/api/models` folds one. @param {string} id @param {string} upstream @returns {any} */
  const fam = (id, upstream) => ({ id, upstream, kind: "model", members: [{ id, effort: null, speed: null, thinking: null, window: null }], effort: null, speed: null, thinking: null, window: null });

  // (fails before: yes — the chip and the rows drew `vendorOf`'s letter: Claude Opus an "A", Claude Code's own model a
  // "C" on Cursor's hue)
  test("the chip and the picker's rows wear their maker's mark; an agent's own model its agent's, once the accounts say the agent", () => {
    const body = /** @type {any} */ (doc.document.body);
    body.replaceChildren();
    const s = /** @type {any} */ (createModelSelect({ onPick: () => {} }));
    body.append(s.el);
    s.setFamilies([fam("cc/default", "cc"), fam("claude-opus-5-5", "anthropic"), fam("mystery-9", "lab")]);
    s.set("cc/default");
    const chipTile = () => s.el.querySelector(".model-chip-tile").firstElementChild;
    assert.deepEqual([chipTile().getAttribute("data-maker"), chipTile().textContent], ["other", "C"], "before the accounts: its source's letter");
    s.setAccounts([{ upstream: "cc", agent: "claude-code" }]);
    assert.deepEqual([chipTile().getAttribute("class"), chipTile().getAttribute("data-maker"), chipTile().innerHTML], ["mp-tile is-sm", "anthropic", SPARK_SVG], "the accounts landing paint the chip again");
    s.el.onclick({ stopPropagation() {} });
    const search = body.querySelector(".mp-search-input");
    search.value = "e";
    search.oninput();
    const tiles = /** @type {any[]} */ (body.querySelectorAll(".mp-row")).map((r) => r.querySelector(".mp-tile"));
    assert.deepEqual(tiles.map((t) => [t.getAttribute("data-maker"), t.innerHTML || t.textContent]), [["anthropic", SPARK_SVG], ["anthropic", SPARK_SVG], ["other", "M"]]);
  });

  // (fails before: yes — the search read `vendorOf(f.id).name`: Claude Code's own model ("default") was found by
  // "cursor", and not by "anthropic")
  test("the picker's search finds a model by the maker its tile wears: Claude Code's own model under Anthropic, never Cursor", () => {
    const body = /** @type {any} */ (doc.document.body);
    body.replaceChildren();
    const s = /** @type {any} */ (createModelSelect({ onPick: () => {} }));
    body.append(s.el);
    s.setFamilies([fam("cc/default", "cc"), fam("cu/auto", "cu"), fam("claude-opus-5-5", "api"), fam("glm-5.3", "zai")]);
    s.setAccounts([{ upstream: "cc", agent: "claude-code" }, { upstream: "cu", agent: "cursor" }]);
    s.el.onclick({ stopPropagation() {} });
    const search = body.querySelector(".mp-search-input");
    /** The rows a search lists, by their key. @param {string} words */
    const found = (words) => {
      search.value = words;
      search.oninput();
      return /** @type {any[]} */ (body.querySelectorAll(".mp-row")).map((r) => r.getAttribute("data-key"));
    };
    assert.deepEqual(found("cursor"), ["row:cu:cu/auto"], "Cursor's own model alone");
    assert.deepEqual(found("anthropic"), ["row:cc:cc/default", "row:api:claude-opus-5-5"]);
    assert.deepEqual([found("zhipu"), found("z.ai")], [["row:zai:glm-5.3"], ["row:zai:glm-5.3"]], "a maker by its company's name and its mark's");
    assert.equal(s.matches("cursor"), true);
    s.setAccounts([]);
    assert.deepEqual(found("cursor"), [], "no account says the agents: nobody's \"auto\" or \"default\" is Cursor's by its name");
  });
});

// (fails before: yes — another machine's chats said nothing of their model)
test("another machine's chats and Now rows keep what they ran on as words, each part checked", () => {
  const m = { id: "studio", name: "Studio", color: "blue", icon: "monitor", status: /** @type {const} */ ("online"), refused: false };
  const [c] = readDeskChats([{ chain: "c1", title: "A chat", ranOn: { model: "claude-opus-5-5\u0000", agent: 7, upstream: "", agentModel: "x".repeat(200) } }], m);
  assert.deepEqual(c.ranOn, { model: "claude-opus-5-5 ", agentModel: "x".repeat(80) });
  assert.equal(readDeskChats([{ chain: "c2", ranOn: "claude" }], m)[0].ranOn, null);
  const desk = readDesk({
    here: { id: "local", name: "This computer", color: "purple", icon: "monitor" },
    machines: [{ ...m, flags: [], recent: [], rows: { needs: [], works: [{ chain: "c1", title: "A chat", group: "works", ranOn: { model: "gpt-5.5", agent: "codex" } }], done: [] } }],
  });
  assert.deepEqual(desk?.machines[0].rows.works[0].ranOn, { model: "gpt-5.5", agent: "codex" });
});

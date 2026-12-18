// @ts-check
// Teams became orchestrators (the plan's p8): what an old data folder holds moves once, at start — your teams onto
// orchestrator cards, a shipped team you changed onto its orchestrator or one of its own, the chats a team led onto
// `model.meta` — and the settings Teams had keep every chat's settings hash as it was (core/legacy-teams.js,
// app/teams-moved.js).
// (fails before: yes — nothing moved a team or a team-led chat: their work was lost with Teams)
import { describe, test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDirs } from "./helpers/wait.js";
import { LEGACY_TEAM_TO_META, cardFromTeam, chatMove, legacyTeamAgent, plainKey } from "../src/core/legacy-teams.js";
import { RETIRED_KNOBS, retiredOf } from "../src/core/retired-knobs.js";
import { TEAMS_MOVED_FILE, keepTeamsBefore, moveTeamCards, moveTeamChats, movedTeams, tagFor, teamsNotice } from "../src/app/teams-moved.js";
import { SHIPPED_CARDS, cardTag, createAgentCardStore } from "../src/services/agent-cards.js";
import { createSavedFlows } from "../src/services/saved-flows.js";
import { createFlowStore } from "../src/services/flow-store.js";
import { checkFlow, flowOf, isMetaBox, writes as boxWrites } from "../src/core/flow.js";
import { stepsInput } from "../src/app/flow-runner.js";
import { KNOBS } from "../src/services/session-settings.js";
import { createConfigStore } from "../src/services/config/store.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const dirs = /** @type {string[]} */ ([]);
const scratch = () => {
  const d = mkdtempSync(join(tmpdir(), "filament-legacy-teams-"));
  dirs.push(d);
  return d;
};
after(() => removeDirs(...dirs));

describe("what a team key, a retired setting and a team-led chat are now", () => {
  test("every team key Filament shipped or folded names the orchestrator doing its work; any other passes through", () => {
    assert.deepEqual(["builders", "methodical", "one-shot", "bughunters", "verifier", "bug-hunter"].map((k) => legacyTeamAgent(k)), ["orchestrator", "orchestrator", "orchestrator", "bughunter", "bughunter", "bughunter"]);
    assert.equal(legacyTeamAgent("my-team"), "my-team");
    // (fails before: yes — a flow's box read the shipped table alone, where a chat read what this folder's teams moved onto)
    const moved = { builders: "builders", "9lives": "lives", lives: "lives-2", orchestrator: "orchestrator-2" };
    assert.deepEqual(["builders", "lives", "orchestrator", "bughunters", "mine"].map((k) => legacyTeamAgent(k, moved)), ["builders", "lives-2", "orchestrator-2", "bughunter", "mine"], "what moved first, then the shipped table");
    assert.ok(Object.values(LEGACY_TEAM_TO_META).every((t) => t === "orchestrator" || t === "bughunter"));
  });

  test("the retired settings are named, a part of one too, at the defaults their knobs have while they stand", () => {
    assert.equal(retiredOf("engine.mode"), "engine.mode");
    assert.equal(retiredOf("subagents.byTeam.builders.workers"), "subagents.byTeam");
    assert.equal(retiredOf("subagents.pool"), null);
    assert.equal(retiredOf("engine.modes"), null, "a prefix is a whole part");
    // While a knob stands, its default is the one the hash counts once it goes: the hash never moves for its going.
    for (const [path, r] of Object.entries(RETIRED_KNOBS)) if (KNOBS[path]) assert.deepEqual(KNOBS[path].default, r.was, path);
  });

  const tags = (/** @type {string} */ key) => ({ builders: "orchestrator", bughunters: "bughunter", mine: "mine" })[key] ?? null;

  test("a chat moves only where a team led it: its own team chat always, another only while Teams were on", () => {
    const led = { engine: { mode: "team", team: "Builders" } };
    assert.deepEqual(chatMove(led, { kind: "team", teamsOn: false, tagOf: tags }), { patch: { model: { meta: "orchestrator" } } }, "a team's own chat, whatever the switch");
    assert.equal(chatMove(led, { kind: "interactive", teamsOn: false, tagOf: tags }), null, "Teams off: its own agent answered, so it stays as it is");
    assert.deepEqual(chatMove(led, { kind: "interactive", teamsOn: true, tagOf: tags }), { patch: { model: { meta: "orchestrator" } } });
    assert.equal(chatMove({ engine: { mode: "model", team: "builders" } }, { kind: "interactive", teamsOn: true, tagOf: tags }), null, "a team named, not leading");
    assert.equal(chatMove({ ...led, model: { meta: "bughunter" } }, { kind: "team", teamsOn: true, tagOf: tags }), null, "already an orchestrator's: a second run changes nothing");
    assert.deepEqual(chatMove({ engine: { mode: "team", team: "gone" } }, { kind: "team", teamsOn: true, tagOf: tags }), { lost: "gone" });
  });

  test("its workers' models become the chat's own list where it holds none", () => {
    const at = (/** @type {any} */ layer) => chatMove(layer, { kind: "team", teamsOn: false, tagOf: tags });
    assert.deepEqual(at({ engine: { mode: "team", team: "mine", teamWorkers: "glm-5", teamEffort: "high" } }), { patch: { model: { meta: "mine" }, subagents: { pool: [{ model: "glm-5", effort: "high" }] } } }, "a Brief's pick");
    assert.deepEqual(at({ engine: { mode: "team", team: "mine" }, subagents: { byTeam: { mine: { workers: [{ model: "a" }, { model: "b", effort: "low" }] } } } }), { patch: { model: { meta: "mine" }, subagents: { pool: [{ model: "a" }, { model: "b", effort: "low" }] } } }, "the chat's rows for that team's workers");
    assert.deepEqual(at({ engine: { mode: "team", team: "mine", teamWorkers: "glm-5" }, subagents: { pool: [{ model: "" }] } }), { patch: { model: { meta: "mine" } } }, "a list of its own stands");
    // (fails before: yes — an effort with no model became a row of the chat's own model, which put every worker on it)
    assert.deepEqual(at({ engine: { mode: "team", team: "mine", teamEffort: "high" } }), { patch: { model: { meta: "mine" } }, dropped: true }, "an effort alone names no model: said, never a row");
    assert.deepEqual(at({ engine: { mode: "team", team: "mine", teamEffort: "high" }, subagents: { byTeam: { mine: { workers: [{ model: "a", effort: "low" }] } } } }), { patch: { model: { meta: "mine" }, subagents: { pool: [{ model: "a", effort: "high" }] } } }, "the Brief's effort on its rows");
  });
});

describe("a team's fields as an orchestrator card", () => {
  test("its tag is its key where a tag can be it and is free, else made one", () => {
    const none = () => false;
    assert.equal(tagFor("mine", none), "mine");
    assert.equal(tagFor("a", none), "team-a", "too short for a tag");
    assert.equal(tagFor("9lives", none), "lives", "a tag starts with a letter");
    assert.equal(tagFor("x".repeat(40), none), "x".repeat(24));
    assert.equal(tagFor("mine", (t) => t === "mine"), "mine-2");
  });

  test("every card a team becomes is one a card store takes, its losses said", () => {
    const cards = createAgentCardStore({ dataDir: scratch() });
    const isWorker = (/** @type {string} */ t) => !!cards.find(t) && !cards.find(t)?.meta;
    const lead = { name: "Lead", goodFor: "Leads well", thinks: "Lead carefully.", toolsOff: ["web"], mayRun: ["npm test"] };
    const { input, lost } = cardFromTeam(
      {
        name: "Fixers",
        members: [
          { tag: "builder", name: "Fixer", line: "Fix it small.", model: "m-a", effort: "high" },
          { tag: "builder", name: "Second", line: "Fix the rest.", model: "m-b" },
          { tag: "reviewer", line: "Read it." },
          { tag: "nobody", line: "Gone." },
        ],
        models: ["m-w"],
        efforts: { "m-w": "low", other: "high" },
        leadModels: ["m-l"],
        leadEfforts: { "m-l": "medium" },
        check: "npm test",
      },
      { tag: "fixers", lead, isWorker },
    );
    assert.equal(input.may, "edit");
    assert.deepEqual(input.models, ["m-l"]);
    assert.deepEqual(input.efforts, { "m-l": "medium" });
    assert.deepEqual(input.workers, { models: ["m-w"], efforts: { "m-w": "low" }, byCard: { builder: [{ model: "m-a", effort: "high" }] }, ask: ["builder", "reviewer"], parallelize: true });
    assert.match(input.thinks, /^Lead carefully\.\n\nHow each worker is briefed:\n- Fixer \(@builder\): Fix it small\.\n- Second \(@builder\): Fix the rest\.\n- @reviewer: Read it\.\n\nEvery worker that edits runs this check/);
    assert.deepEqual(input.mayRun, ["npm test"]);
    assert.equal(lost.length, 3, lost.join("\n"));
    assert.match(lost.join("\n"), /no agent `@nobody`/);
    assert.match(lost.join("\n"), /Second's own model/);
    assert.match(lost.join("\n"), /check's leave to run without asking/);
    const made = cards.create(input);
    assert.deepEqual([made.tag, made.meta, made.may, made.workers?.ask], ["fixers", true, "edit", ["builder", "reviewer"]]);

    const hunt = cardFromTeam({ name: "Finders", readOnly: true, members: [{ tag: "reviewer", line: "Hunt." }] }, { tag: "finders", lead, isWorker });
    assert.equal(hunt.input.may, "read");
    assert.equal(hunt.input.mayRun, undefined, "a card that reads runs nothing");
    assert.equal(cards.create(hunt.input).may, "read");
  });

  // (fails before: yes — a custom lead's words were the card's whole instructions: a team led by Builder became an
  // orchestrator told to make one change and only that)
  test("a lead of yours: an orchestrator's words first, its own after them; its own models where the team named none", () => {
    const base = { goodFor: "Leads", thinks: "You are an orchestrator." };
    const lead = { goodFor: "", thinks: "Build it.", models: ["m-own"], efforts: { "m-own": "high" } };
    const { input } = cardFromTeam({ name: "Mine", members: [] }, { tag: "mine", lead, base, isWorker: () => true });
    assert.equal(input.thinks, "You are an orchestrator.\n\nHow this team's lead ran it, in its own words:\nBuild it.");
    assert.equal(input.goodFor, "Leads");
    assert.deepEqual([input.models, input.efforts], [["m-own"], { "m-own": "high" }]);
    const named = cardFromTeam({ name: "Mine", members: [], leadModels: ["m-team"] }, { tag: "mine", lead, base, isWorker: () => true });
    assert.deepEqual(named.input.models, ["m-team"], "the team's own list first");
  });

  test("a seat's effort with no model is said, never a row; a plugin's agent keeps its tag", () => {
    const tagIn = (/** @type {unknown} */ v) => cardTag(v) ?? plainKey(v);
    const { input, lost } = cardFromTeam(
      { name: "Mine", members: [{ tag: "reviewer", name: "Hard", effort: "high" }, { tag: "acme:security", line: "Audit." }] },
      { tag: "mine", lead: { goodFor: "x", thinks: "y" }, isWorker: () => true, tagIn },
    );
    assert.deepEqual(input.workers.byCard, {});
    assert.deepEqual(input.workers.ask, ["reviewer", "acme:security"]);
    assert.match(lost.join("\n"), /Hard's effort: a worker's row names a model, and it named none/);
  });

  // (fails before: yes — the review of 12-07: a word Teams kept as an effort that is no level went into the card, whose
  // save refuses it whole, and the team was lost; a chat's rows took it too)
  test("an effort that is no level is dropped alone, said, and the card a store takes", () => {
    const { input, lost } = cardFromTeam(
      {
        name: "Odd",
        leadModels: ["m-l", "m-k"],
        leadEfforts: { "m-l": "turbo", "m-k": "high" },
        models: ["m-w"],
        efforts: { "m-w": "fast" },
        members: [{ tag: "builder", name: "Fixer", model: "m-a", effort: "ludicrous" }],
      },
      { tag: "odd", lead: { goodFor: "x", thinks: "y" }, isWorker: () => true },
    );
    assert.deepEqual(input.efforts, { "m-k": "high" });
    assert.deepEqual([input.workers.efforts, input.workers.byCard], [{}, { builder: [{ model: "m-a" }] }]);
    assert.match(lost.join("\n"), /its lead's effort on m-l: no level Filament knows/);
    assert.match(lost.join("\n"), /its workers' effort on m-w: no level Filament knows/);
    assert.match(lost.join("\n"), /Fixer's effort `ludicrous`: no level Filament knows/);
    const cards = createAgentCardStore({ dataDir: scratch() });
    assert.equal(cards.create(input).tag, "odd");
    const at = (/** @type {any} */ layer) => chatMove(layer, { kind: "harness", teamsOn: true, tagOf: () => "odd" });
    assert.deepEqual(at({ engine: { mode: "team", team: "odd", teamWorkers: "glm-5", teamEffort: "warp" } }), { patch: { model: { meta: "odd" }, subagents: { pool: [{ model: "glm-5" }] } } });
    assert.deepEqual(at({ engine: { mode: "team", team: "odd" }, subagents: { byTeam: { odd: { workers: [{ model: "a", effort: "nope" }] } } } }), { patch: { model: { meta: "odd" }, subagents: { pool: [{ model: "a" }] } } });
  });
});

/**
 * An archive as moveTeamChats reads it: each chat's own layer, its kind, and whether Filament made it (`native`,
 * as a chat's head says it): one an outside client made says `native: false`.
 * @param {{ id: string, kind: string, settings: any, native?: boolean }[]} chats
 */
const archiveOf = (chats) => ({
  chainIds: () => chats.map((c) => c.id),
  chainSettings: (/** @type {string} */ id) => chats.find((c) => c.id === id)?.settings ?? {},
  chainLayers: ({ has = "" } = {}) => chats.filter((c) => JSON.stringify(c.settings).includes(has)).map(({ id, settings }) => ({ id, settings })),
  chainHead: (/** @type {string} */ id) => {
    const c = chats.find((x) => x.id === id);
    return c ? { ...c, native: c.native ?? true } : null;
  },
});
/** A settings write that keeps what it was given. */
const writes = () => {
  /** @type {[string, any][]} */
  const wrote = [];
  return { wrote, patch: (/** @type {string} */ id, /** @type {any} */ p) => (wrote.push([id, p]), { errors: [] }) };
};

describe("a data folder's teams and team-led chats, moved once", () => {
  const dataDir = scratch();
  const teamsJson = JSON.stringify({
    version: 2,
    teams: {
      mine: { name: "Mine", lead: "builder", members: [{ tag: "builder", line: "Build." }], models: ["m-w"] },
      held: { name: "Held", lead: "gone-lead", members: [] },
      "from-builders": { name: "From Builders", lead: "buildlead", members: [{ tag: "reviewer", line: "Review." }] },
      "from-tenx": { name: "From 10x", lead: "tenx", members: [] },
    },
    shipped: { builders: { models: ["m-b"], leadModels: ["m-lead"] } },
  });
  writeFileSync(join(dataDir, "teams.json"), teamsJson);
  writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: {}, shipped: { huntlead: { thinks: "Hunt my way.", toolsOff: ["web"] } } }));

  test("your teams become orchestrators; the shipped ones, their models or one of their own; teams.json stays", () => {
    keepTeamsBefore({ dataDir, teamsOn: true });
    // The card store's first save drops what was set in place on a lead it no longer ships: what was kept first stands.
    writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: {} }));
    const cards = createAgentCardStore({ dataDir });
    const moved = moveTeamCards({ dataDir, cards });
    assert.deepEqual(moved.teams, { mine: "mine", "from-builders": "from-builders", "from-tenx": "from-tenx", bughunters: "bughunters" });
    const mine = cards.find("mine");
    assert.equal(mine?.meta, true);
    assert.deepEqual(mine?.workers?.ask, ["builder"]);
    assert.match(String(mine?.thinks), /^You are an orchestrator[\s\S]*\n\nHow this team's lead ran it, in its own words:\nYou build: /, "its lead a card of yours: the orchestrator's words, then its own");
    assert.equal(mine?.from, "orchestrator");
    assert.equal(cards.find("from-builders")?.from, "orchestrator", "a team the shipped lead led takes the orchestrator's words");
    assert.match(String(cards.find("from-builders")?.thinks), /^You are an orchestrator/);
    assert.doesNotMatch(String(cards.find("from-builders")?.thinks), /its own words/);
    assert.equal(cards.find("from-tenx")?.from, "orchestrator", "a folded team's lead does the orchestrator's work too");
    assert.deepEqual(cards.find("orchestrator")?.models, ["m-lead"], "Builders' models alone: onto the shipped orchestrator");
    assert.deepEqual(cards.find("orchestrator")?.workers?.models, ["m-b"]);
    const hunters = cards.find("bughunters");
    assert.deepEqual([hunters?.meta, hunters?.may, hunters?.name], [true, "read", "BugHunters"], "its lead's words changed: an orchestrator of its own, read-only");
    assert.match(String(hunters?.thinks), /^Hunt my way\./);
    assert.deepEqual(hunters?.toolsOff, ["web"], "a list set in place on its lead goes with its words");
    assert.match(moved.said.join("\n"), /Not moved: Held: its lead `@gone-lead` is gone/);
    assert.equal(readFileSync(join(dataDir, "teams.json"), "utf8"), teamsJson, "left for an older Filament");
    const again = moveTeamCards({ dataDir, cards: createAgentCardStore({ dataDir }) });
    assert.deepEqual(again, moved, "a second start moves nothing");
  });

  test("the chats teams led run as their orchestrators, once, and the notice is handed once it is kept", () => {
    const archive = archiveOf([
      { id: "c1", kind: "team", settings: { engine: { mode: "team", team: "mine" } } },
      { id: "c2", kind: "interactive", settings: { engine: { mode: "team", team: "builders" } } },
      { id: "c3", kind: "interactive", settings: { "engine.mode": "team", "engine.team": "held" } },
    ]);
    const { wrote, patch } = writes();
    const moved = moveTeamChats({ dataDir, archive, patch });
    assert.deepEqual(wrote, [["c1", { model: { meta: "mine" } }], ["c2", { model: { meta: "orchestrator" } }]], "c3, a dotted layer, is read too: its team is gone, said below");
    assert.match(moved.said.join("\n"), /2 chats teams led run as their orchestrators now/);
    assert.match(moved.said.join("\n"), /Not moved: the chats team `held` led/);
    moveTeamChats({ dataDir, archive, patch });
    assert.equal(wrote.length, 2, "a second start writes nothing");
    // (fails before: yes — the record said handed before the card was written: a start cut between them lost it)
    assert.throws(() =>
      teamsNotice({
        dataDir,
        hand: () => {
          throw new Error("cut");
        },
      }),
    );
    /** @type {string[][]} */
    const handed = [];
    const lines = teamsNotice({ dataDir, hand: (l) => handed.push(l) });
    assert.ok(lines?.some((l) => /Mine is now the orchestrator @mine/.test(l)));
    assert.equal(handed.length, 1);
    assert.equal(teamsNotice({ dataDir, hand: (l) => handed.push(l) }), null, "handed once");
    assert.equal(JSON.parse(readFileSync(join(dataDir, TEAMS_MOVED_FILE), "utf8")).noticed, true);
    assert.equal(movedTeams(dataDir)?.mine, "mine", "a flow's box reads the same record");
  });
});

describe("a move cut halfway, and tags a card cannot take", () => {
  // (fails before: yes — the record was written after every card was made: a start cut after one made it again as @mine-2)
  test("a start cut after a team's card was made goes on under its tag: no second card", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: { mine: { name: "Mine", lead: "builder", members: [] } } }));
    const kept = keepTeamsBefore({ dataDir, teamsOn: false });
    const cards = createAgentCardStore({ dataDir });
    // As the cut start left it: the tag kept, its card made, the team not yet done.
    writeFileSync(join(dataDir, TEAMS_MOVED_FILE), JSON.stringify({ ...kept, teams: { mine: "mine" } }));
    cards.create({ tag: "mine", name: "Mine", goodFor: "x", thinks: "y", meta: true, may: "edit" });
    const moved = moveTeamCards({ dataDir, cards });
    assert.deepEqual(cards.list().filter((c) => c.tag.startsWith("mine")).map((c) => c.tag), ["mine"]);
    assert.match(moved.said.join("\n"), /Mine is now the orchestrator @mine/);
  });

  test("a key a card cannot take, or one a card the store keeps but cannot use holds, moves under another tag", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: { mode: { name: "Mode", lead: "builder", members: [] }, mine: { name: "Mine", lead: "builder", members: [] } } }));
    // (fails before: yes — the held card was written over, and `mode` said no tag could be made)
    writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: { mine: { name: "Mine", goodFor: "x", thinks: "t", sees: { conversation: "old" } } } }));
    keepTeamsBefore({ dataDir, teamsOn: false });
    const cards = createAgentCardStore({ dataDir });
    assert.deepEqual(cards.held().map((h) => h.tag), ["mine"]);
    assert.deepEqual(moveTeamCards({ dataDir, cards }).teams, { mode: "team-mode", mine: "mine-2" });
    assert.deepEqual(cards.held().map((h) => h.tag), ["mine"], "the held card stays");
    assert.equal(tagFor("mem", () => false), "team-mem");
  });

  test("nothing moves before what Teams left is kept", () => {
    const dataDir = scratch();
    assert.throws(() => moveTeamCards({ dataDir, cards: createAgentCardStore({ dataDir }) }), /keepTeamsBefore/);
    assert.throws(() => moveTeamChats({ dataDir, archive: archiveOf([]), patch: () => ({ errors: [] }) }), /keepTeamsBefore/);
  });

  // (fails before: yes — the review of p8a: a chat a team of yours led found no tag before its card was made, and was
  // said lost for good)
  test("the chats wait for the teams' cards: a chat a team of yours led moves onto the card that team became", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: { mine: { name: "Mine", lead: "builder", members: [] } } }));
    keepTeamsBefore({ dataDir, teamsOn: true });
    const archive = archiveOf([{ id: "c1", kind: "team", settings: { engine: { mode: "team", team: "mine" } } }]);
    const { wrote, patch } = writes();
    assert.throws(() => moveTeamChats({ dataDir, archive, patch }), /moveTeamCards/);
    moveTeamCards({ dataDir, cards: createAgentCardStore({ dataDir }) });
    moveTeamChats({ dataDir, archive, patch });
    assert.deepEqual(wrote, [["c1", { model: { meta: "mine" } }]]);
  });

  // (fails before: yes — the review of p8a: a save that failed for a reason that passes was said "Not moved" and the
  // team marked done for good)
  test("a card the store refuses in words is said; a failure that may pass throws, and the next start makes it", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: { mine: { name: "Mine", lead: "builder", members: [] }, too: { name: "Too", lead: "builder", members: [] } } }));
    keepTeamsBefore({ dataDir, teamsOn: false });
    const cards = createAgentCardStore({ dataDir });
    let tries = 0;
    const held = {
      ...cards,
      create: (/** @type {any} */ input) => {
        if (input.tag === "too" && tries++ === 0) throw Object.assign(new Error("EBUSY: the file is held"), { code: "EBUSY" });
        return cards.create(input);
      },
    };
    assert.throws(() => moveTeamCards({ dataDir, cards: held }), /EBUSY/);
    const after = JSON.parse(readFileSync(join(dataDir, TEAMS_MOVED_FILE), "utf8"));
    assert.deepEqual([after.done, after.cards], [["mine"], false], "mine made and kept; too not done");
    const moved = moveTeamCards({ dataDir, cards: held });
    assert.deepEqual([cards.find("too")?.meta, moved.cards, moved.said.filter((l) => /^Not moved/.test(l))], [true, true, []]);
    // Refused in words: said, and done.
    const refusing = scratch();
    writeFileSync(join(refusing, "teams.json"), JSON.stringify({ version: 2, teams: { mine: { name: "Mine", lead: "builder", members: [] } } }));
    keepTeamsBefore({ dataDir: refusing, teamsOn: false });
    const store = createAgentCardStore({ dataDir: refusing });
    const no = {
      ...store,
      create: () => {
        throw Object.assign(new Error("A card called Mine already exists."), { status: 400 });
      },
    };
    const said = moveTeamCards({ dataDir: refusing, cards: no });
    assert.deepEqual([said.cards, said.said.filter((l) => /^Not moved/.test(l))], [true, ["Not moved: Mine: A card called Mine already exists"]]);
  });

  // (fails before: yes — the review of p8a: a file that did not read was taken for none: the record written fresh over
  // one that held, and every card made again)
  test("a record that does not read stops the move; a teams.json that does not read is said", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, TEAMS_MOVED_FILE), "{ cut");
    assert.throws(() => keepTeamsBefore({ dataDir, teamsOn: false }), /teams-moved.json does not read as JSON/);
    const broken = scratch();
    writeFileSync(join(broken, "teams.json"), "{ cut");
    assert.deepEqual(keepTeamsBefore({ dataDir: broken, teamsOn: false }).said, ["Not moved: your teams: teams.json does not read as JSON"]);
  });

  // (fails before: yes — the review of p8a: a team of yours led by Builders' lead lost the models set in place on that
  // lead, which it ran on)
  test("a team of yours led by Builders' lead runs on the models set in place on it, where the team named none", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: { mine: { name: "Mine", lead: "buildlead", members: [] } } }));
    writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: {}, shipped: { buildlead: { models: ["m-set"], efforts: { "m-set": "high" } } } }));
    keepTeamsBefore({ dataDir, teamsOn: false });
    writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: {} }));
    const cards = createAgentCardStore({ dataDir });
    moveTeamCards({ dataDir, cards });
    assert.deepEqual([cards.find("mine")?.models, cards.find("mine")?.efforts], [["m-set"], { "m-set": "high" }]);
  });

  // (fails before: yes — the review of 12-07: an effort that is no level beside a shipped team's models failed the
  // card's update, and its models were lost with it)
  test("a shipped team's models move onto its orchestrator with an effort that is no level dropped, said", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: {}, shipped: { builders: { leadModels: ["m-lead"], leadEfforts: { "m-lead": "turbo" }, models: ["m-w"], efforts: { "m-w": "fast" } } } }));
    writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: {} }));
    keepTeamsBefore({ dataDir, teamsOn: false });
    const cards = createAgentCardStore({ dataDir });
    const moved = moveTeamCards({ dataDir, cards });
    const card = cards.find("orchestrator");
    assert.deepEqual([card?.models, card?.efforts, card?.workers?.models, card?.workers?.efforts], [["m-lead"], {}, ["m-w"], {}]);
    const said = JSON.stringify(moved);
    assert.match(said, /its lead's effort on m-lead: no level Filament knows/);
    assert.match(said, /its workers' effort on m-w: no level Filament knows/);
  });

  // (fails before: yes — the review of p8a: a shipped team's entry holding its shipped name and lead, from a file Teams
  // never wrote again, made an orchestrator of its own)
  test("a shipped team's entry that holds only what shipped changes nothing", () => {
    const dataDir = scratch();
    writeFileSync(join(dataDir, "teams.json"), JSON.stringify({ version: 2, teams: {}, shipped: { builders: { name: "Builders", lead: "buildlead", readOnly: false }, bughunters: { name: "BugHunters", readOnly: true, check: "" } } }));
    keepTeamsBefore({ dataDir, teamsOn: false });
    const cards = createAgentCardStore({ dataDir });
    const moved = moveTeamCards({ dataDir, cards });
    assert.deepEqual([moved.teams, cards.list().filter((c) => c.meta).map((c) => c.tag).sort()], [{}, ["bughunter", "orchestrator"]]);
    // Its name changed: an orchestrator of its own.
    const named = scratch();
    writeFileSync(join(named, "teams.json"), JSON.stringify({ version: 2, teams: {}, shipped: { builders: { name: "Our builders" } } }));
    keepTeamsBefore({ dataDir: named, teamsOn: false });
    assert.deepEqual(moveTeamCards({ dataDir: named, cards: createAgentCardStore({ dataDir: named }) }).teams, { builders: "builders" });
  });
});

describe("chats your defaults had a team lead", () => {
  // (fails before: yes — only a chat's own layer was read: a chat led through your defaults was left plain)
  test("each harness chat that names no engine of its own moves; one that names its own, or another kind, stays", () => {
    const dataDir = scratch();
    keepTeamsBefore({ dataDir, teamsOn: true, defaults: { engine: { mode: "team", team: "builders", teamWorkers: "glm-5" } } });
    moveTeamCards({ dataDir, cards: createAgentCardStore({ dataDir }) });
    const archive = archiveOf([
      { id: "c1", kind: "interactive", settings: {} },
      { id: "c2", kind: "interactive", settings: { engine: { mode: "model" } } },
      { id: "c3", kind: "fork", settings: { "engine.team": "bughunters" } },
      { id: "c4", kind: "routine", settings: {} },
      // (fails before: yes — the review of p8a: an outside client's chat, which your defaults never reached
      // (session-settings.js `chainBeneath`), was moved onto an orchestrator)
      { id: "c5", kind: "interactive", settings: {}, native: false },
    ]);
    const { wrote, patch } = writes();
    const moved = moveTeamChats({ dataDir, archive, patch });
    assert.deepEqual(wrote, [
      ["c1", { model: { meta: "orchestrator" }, subagents: { pool: [{ model: "glm-5" }] } }],
      ["c3", { model: { meta: "bughunter" }, subagents: { pool: [{ model: "glm-5" }] } }],
    ], "c5 is an outside client's: as it was");
    assert.match(moved.said.join("\n"), /Your defaults had a team lead every chat: a new chat starts on its own model now; pick @orchestrator/);
  });

  test("Teams off: your defaults led nothing, so nothing moves", () => {
    const dataDir = scratch();
    keepTeamsBefore({ dataDir, teamsOn: false, defaults: { engine: { mode: "team", team: "builders" } } });
    moveTeamCards({ dataDir, cards: createAgentCardStore({ dataDir }) });
    const { wrote, patch } = writes();
    moveTeamChats({ dataDir, archive: archiveOf([{ id: "c1", kind: "interactive", settings: {} }]), patch });
    assert.deepEqual(wrote, []);
  });
});

test("loading the config says whether Teams were on, which the schema no longer keeps", () => {
  const on = scratch();
  createConfigStore({ dataDir: on });
  const file = join(on, "config.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), experimental: { teams: true } }));
  assert.equal(createConfigStore({ dataDir: on }).loaded.retired.teams, true);
  assert.equal(createConfigStore({ dataDir: scratch() }).loaded.retired.teams, false, "a new data folder");
});

// (fails before: yes — p8c's review: a first start whose keep failed lost the Teams switch at the config's next save and
// what was set on the shipped leads at the card store's first, so the start that tried again moved neither)
test("what Teams left stays in the config and the agents file, whatever they save, so a start that tries the move again reads it", () => {
  const dataDir = scratch();
  createConfigStore({ dataDir });
  const file = join(dataDir, "config.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), experimental: { teams: true } }));
  writeFileSync(join(dataDir, "agents.json"), JSON.stringify({ version: 1, agents: {}, shipped: { huntlead: { thinks: "Hunt my way." }, product: { goodFor: "Shaping things." } } }));
  // The first start's keep fails: its record is a folder no read takes.
  const record = join(dataDir, TEAMS_MOVED_FILE);
  mkdirSync(record);
  const config = createConfigStore({ dataDir });
  assert.throws(() => keepTeamsBefore({ dataDir, teamsOn: config.loaded.retired.teams }));
  // That start saves both, as any does.
  config.set({ ...config.get(), ui: { ...config.get().ui, theme: "dark" } });
  config.save();
  const cards = createAgentCardStore({ dataDir });
  cards.create({ tag: "docs", name: "Docs", goodFor: "Docs.", thinks: "Write docs.", may: "edit" });
  const agents = JSON.parse(readFileSync(join(dataDir, "agents.json"), "utf8"));
  assert.deepEqual(agents.shipped?.huntlead, { thinks: "Hunt my way." }, "a lead's set kept as the file held it");
  assert.equal(agents.shipped?.product?.goodFor, "Shaping things.", "a shipped card's set as the store writes it");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).experimental?.teams, true, "the switch kept as the file held it");
  // The next start keeps what Teams left, as the first would have.
  removeTreeSync(record);
  const kept = keepTeamsBefore({ dataDir, teamsOn: createConfigStore({ dataDir }).loaded.retired.teams });
  assert.equal(kept.source?.teamsOn, true);
  assert.deepEqual(kept.source?.leadSets, { huntlead: { thinks: "Hunt my way." } });
});

test("a saved flow's box for a folded team loads as the orchestrator doing its work, and runs; the flow that ships hunts with Bug Hunter", () => {
  const dir = scratch();
  const steps = [{ why: "First", boxes: [{ id: "build", kind: "team", agent: "builders", words: "Build it", needs: [] }] }, { why: "Then", boxes: [{ id: "hunt", kind: "team", agent: "bug-hunter", words: "Hunt it", needs: ["build"] }, { id: "check", kind: "team", agent: "verifier", words: "Check it", needs: ["build"] }] }];
  writeFileSync(join(dir, "flows-saved.json"), JSON.stringify({ version: 1, flows: { old: { name: "Old", steps, at: 1 } } }));
  const kept = /** @type {any} */ (createSavedFlows({ dataDir: dir }).find("old"));
  assert.deepEqual(kept.steps.flatMap((/** @type {any} */ s) => s.boxes.map((/** @type {any} */ b) => b.agent)), ["orchestrator", "bughunter", "bughunter"]);
  const cards = Object.entries(SHIPPED_CARDS).map(([tag, c]) => ({ tag, name: c.name, goodFor: c.goodFor, may: /** @type {any} */ (c).may, meta: /** @type {any} */ (c).meta === true }));
  const roster = { cards };
  const flow = flowOf({ title: kept.name, goal: "Ship it", steps: kept.steps }, roster, { id: "f1", chainId: "c1", at: 1 });
  assert.equal(checkFlow(flow, roster), null, "the old flow runs");
  const shipped = /** @type {any} */ (createSavedFlows({ dataDir: null }).list().find((f) => f.shipped));
  assert.ok(JSON.stringify(shipped.steps).includes('"id":"hunt","kind":"agent","agent":"bughunter"'), JSON.stringify(shipped.steps));
});

// (fails before: yes — p8c's review: a record that did not read threw in every flow's read, and a box read before the
// move of the cards kept the fallback for good: a team keyed "reviewer" ran as the Reviewer, never its orchestrator)
test("a box that named a team keeps the team's key until the move of the cards is done, and the record never throws", () => {
  const dataDir = scratch();
  /** @type {string[]} */
  const said = [];
  const log = (/** @type {string} */ _level, /** @type {string} */ msg) => said.push(msg);
  writeFileSync(join(dataDir, TEAMS_MOVED_FILE), "{ not json");
  assert.equal(movedTeams(dataDir, log), null, "a record that does not read: nothing moved yet");
  assert.equal(movedTeams(dataDir, log), null);
  assert.equal(said.length, 1, "said once");
  const steps = [{ why: "Review", boxes: [{ id: "rev", kind: "team", agent: "reviewer", words: "Review it", needs: [] }] }];
  writeFileSync(join(dataDir, "flows-saved.json"), JSON.stringify({ version: 1, flows: { old: { name: "Old", steps, at: 1 } } }));
  const before = createSavedFlows({ dataDir, movedTeams: () => movedTeams(dataDir, log) });
  const box = /** @type {any} */ (before.find("old")).steps[0].boxes[0];
  assert.deepEqual([box.kind, box.meta, box.agent, box.team], ["agent", true, "reviewer", "reviewer"], "the team's key kept beside what it runs as now");
  // Started before the move: the box is an orchestrator's, never the Reviewer worker that shares its key, and the flow
  // is refused in words until its orchestrator is there; a keep holds the team's key.
  const cards = Object.entries(SHIPPED_CARDS).map(([tag, c]) => ({ tag, name: c.name, goodFor: c.goodFor, may: /** @type {any} */ (c).may, meta: /** @type {any} */ (c).meta === true }));
  const early = flowOf({ title: "Old", goal: "Ship it", steps: [.../** @type {any} */ (before.find("old")).steps, { why: "Then", boxes: [{ id: "fix", agent: "builder", words: "Fix it", needs: ["rev"] }] }] }, { cards, moved: null }, { id: "f0", chainId: "c1", at: 1 });
  const ran = early.steps[0].boxes[0];
  assert.deepEqual([ran.agent, ran.meta, ran.team, isMetaBox(ran, { cards })], ["reviewer", true, "reviewer", true]);
  assert.equal(checkFlow(early, { cards }), "reviewer (step 1): the team reviewer has no orchestrator yet: Filament moves your teams onto orchestrators as it starts, and this one has not moved (its log says why)");
  assert.equal(stepsInput(early)[0].boxes[0].team, "reviewer");
  before.save({ name: "Other", steps: [{ why: "x", boxes: [{ id: "a", kind: "agent", agent: "builder", words: "Build", needs: [] }] }] });
  assert.equal(JSON.parse(readFileSync(join(dataDir, "flows-saved.json"), "utf8")).flows.old.steps[0].boxes[0].team, "reviewer", "and the file keeps it");
  // The move of the cards made the team @reviewer-2: the next read runs that.
  writeFileSync(join(dataDir, TEAMS_MOVED_FILE), JSON.stringify({ version: 1, at: 1, source: null, teams: { reviewer: "reviewer-2" }, done: ["reviewer"], cards: true, chats: false, noticed: false, said: [] }));
  const after = /** @type {any} */ (createSavedFlows({ dataDir, movedTeams: () => movedTeams(dataDir, log) }).find("old")).steps[0].boxes[0];
  assert.deepEqual([after.agent, after.meta, after.team], ["reviewer-2", true, undefined]);
  // A box of a chat's flow too, its run's own record.
  const dir = join(dataDir, "flows");
  mkdirSync(dir);
  writeFileSync(join(dir, "c1.json"), JSON.stringify({ version: 1, flows: [{ id: "f1", steps }] }));
  const store = createFlowStore({ dir, movedTeams: () => movedTeams(dataDir, log) });
  const kept = /** @type {any} */ (store.list("c1"))[0].steps[0].boxes[0];
  assert.deepEqual([kept.kind, kept.agent, kept.team], ["agent", "reviewer-2", undefined]);
});

// (fails before: yes — the review of p8c's fixes: a box a team ran kept the team's key as its agent, so an edit or a keep
// of a flow cut by the update refused "builders was a team…", and the person's only way out was Stop)
test("a flow that started under Teams reads the box a team ran as the orchestrator doing its work: it checks, keeps and writes as any box", () => {
  const dir = join(scratch(), "flows");
  mkdirSync(dir);
  const box = (/** @type {any} */ b) => ({ name: b.agent, words: "Do it", needs: [], gate: false, readOnly: false, model: null, sees: null, result: null, verdict: null, goneOn: false, sentBack: 0, sends: 0, error: null, usd: 0, startedAt: null, endedAt: null, past: [], ran: [], ...b });
  const steps = [
    { why: "First", boxes: [box({ id: "build", kind: "team", agent: "builders", name: "Builders", state: "done", run: { team: "c-old" }, result: { text: "Built.", at: 1 } })] },
    { why: "Then", boxes: [box({ id: "hunt", kind: "team", agent: "bughunters", name: "BugHunters", needs: ["build"], state: "waits", run: null })] },
  ];
  writeFileSync(join(dir, "c1.json"), JSON.stringify({ version: 1, flows: [{ id: "f1", chainId: "c1", title: "Old", goal: "Ship it", state: "cut", at: 1, steps }] }));
  const flow = /** @type {any} */ (createFlowStore({ dir, movedTeams: () => ({}) }).list("c1"))[0];
  const [built, hunt] = flow.steps.map((/** @type {any} */ s) => s.boxes[0]);
  assert.deepEqual([built.kind, built.agent, built.meta, built.team, built.run], ["agent", "orchestrator", true, undefined, { team: "c-old" }], "its run stays the team's chat");
  assert.deepEqual([hunt.agent, hunt.meta], ["bughunter", true]);
  const cards = Object.entries(SHIPPED_CARDS).map(([tag, c]) => ({ tag, name: c.name, goodFor: c.goodFor, may: /** @type {any} */ (c).may, meta: /** @type {any} */ (c).meta === true }));
  assert.equal(checkFlow(flow, { cards }), null, "an edit's check of the steps that started passes");
  assert.deepEqual([boxWrites(built, { cards }), boxWrites(hunt, { cards })], [true, false]);
  const again = flowOf({ title: "Kept", goal: "Ship it", steps: stepsInput(flow) }, { cards, moved: {} }, { id: "f2", chainId: "c1", at: 2 });
  assert.deepEqual(again.steps.map((s) => [s.boxes[0].agent, s.boxes[0].meta]), [["orchestrator", true], ["bughunter", true]], "a keep starts as the orchestrators");
  assert.equal(checkFlow(again, { cards }), null);
  // (fails before: yes — the review of p8: a keep dropped the box's mark, so with its orchestrator's card gone it came
  // back a worker's box)
  const kept = flowOf({ title: "Kept", goal: "Ship it", steps: stepsInput(again) }, { cards: [], moved: {} }, { id: "f3", chainId: "c1", at: 3 });
  assert.deepEqual(kept.steps.map((s) => [s.boxes[0].agent, s.boxes[0].meta]), [["orchestrator", true], ["bughunter", true]], "its card gone, still an orchestrator's box");
});

// @ts-check
// `filament library agents` (x81b): Library › Agents from the command line — list, show, add, edit, remove, and whether
// your agent may use one by itself — through the routes the Library's pages write with. Its teams went with Teams (the
// plan's p8).
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { EXIT } from "../src/cli/client.js";
import { runCli } from "../src/cli/main.js";
import { listOf } from "../src/cli/library.js";
import { startApp, fakeUpstream } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

describe("filament library, against a running Filament", () => {
  /** @type {string} */
  let root;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-cli-library-"));
    up = await fakeUpstream(() => undefined);
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        // `ghost`: a tag left on the list by an agent that is gone (a plugin's, removed).
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "", subagents: { ask: ["ghost"] } };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /** A command as an agent runs it: no terminal, stdin `input`. @param {string[]} argv @param {string} [input] */
  const run = async (argv, input = "") => {
    /** @type {{ out: string[], err: string[] }} */
    const said = { out: [], err: [] };
    const term = /** @type {any} */ ({ input: Readable.from(input ? [input] : []), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: shim.dataDir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s) });
    return { code, ...said, text: [...said.out, ...said.err].join("\n") };
  };
  /** @param {string} path */
  const read = async (path) => /** @type {any} */ (await (await shim.api(`/api${path}`)).json());

  // (fails before: yes — the owner's words of 12-11: skills attached to an agent; no card carried one, and new Filament
  // features reach the command line too)
  test("agents: --skills names the Library's skills an agent carries, each whole or =demand; show says how each loads; none clears; a shipped one puts them back", async () => {
    const add = await run(["library", "agents", "add", "skilled", "--name", "Skilled", "--good-for", "works with skills", "--skills", "filament-agents,FILAMENT-SKILL=demand"]);
    assert.equal(add.code, EXIT.ok, add.text);
    assert.deepEqual((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "skilled").skills, [{ name: "filament-agents", load: "full" }, { name: "filament-skill", load: "demand" }]);
    assert.match((await run(["library", "agents", "show", "skilled"])).out.join("\n"), /\n {2}skills: filament-agents \(full\), filament-skill \(on demand\)\n/);
    const unknown = await run(["library", "agents", "edit", "skilled", "--skills", "no-such-skill"]);
    assert.notEqual(unknown.code, EXIT.ok);
    assert.match(unknown.text, /There is no skill named no-such-skill in your Library/);
    assert.equal((await run(["library", "agents", "edit", "skilled", "--skills", "filament-agents=lazy"])).code, EXIT.usage, "a load that is neither");
    assert.equal((await run(["library", "agents", "edit", "skilled", "--skills", "none"])).code, EXIT.ok);
    assert.deepEqual((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "skilled").skills, []);
    assert.equal((await run(["library", "agents", "edit", "orchestrator", "--skills", "filament-orchestrators"])).code, EXIT.ok);
    assert.match((await run(["library", "agents", "show", "orchestrator"])).out.join("\n"), /\n {2}skills: filament-orchestrators \(full\)\n/);
    assert.equal((await run(["library", "agents", "edit", "orchestrator", "--put-back", "skills"])).code, EXIT.ok);
    assert.deepEqual((await read("/agents")).shipped.find((/** @type {any} */ c) => c.tag === "orchestrator").skills, []);
    await run(["library", "agents", "remove", "skilled", "--yes"]);
  });

  // (fails before: yes — no command made or changed a saved agent: an agent asked to make one could only say the steps)
  test("agents: listed with whose each is, one made with its models and what it sees, shown, changed, used by your agent, and removed", async () => {
    assert.match((await run(["help", "library"])).out.join("\n"), /--may copy for tests in a disposable copy/);
    assert.match((await run(["help", "library"])).out.join("\n"), /Git must be installed. Shared dependency folders can change/);
    const list = await run(["library", "agents"]);
    assert.equal(list.code, EXIT.ok, list.text);
    assert.match(list.out.join("\n"), /^TAG +NAME +MAY +MODELS +WHOSE +YOUR AGENT\n/);
    assert.match(list.out.join("\n"), /\n@builder +Builder +edit +the chat's own +Filament +always\n/);
    const add = await run(["library", "agents", "add", "@qa", "--name", "QA", "--good-for", "checks a change against its tests", "--thinks", "You check.", "--may", "read", "--models", "brain-a,brain-b", "--sees", "folded"]);
    assert.equal(add.code, EXIT.ok, add.text);
    assert.match(add.out.join("\n"), /^Saved @qa — QA\.\nYour agent uses it only once you say so: filament library agents use qa on\.$/);
    let card = (await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "qa");
    assert.deepEqual([card.name, card.may, card.models, card.sees.view, card.thinks], ["QA", "read", ["brain-a", "brain-b"], "folded", "You check."]);
    const show = await run(["library", "agents", "show", "qa"]);
    assert.match(show.out.join("\n"), /Git history and diffs/);
    assert.match(show.out.join("\n"), /^@qa — QA \(yours\)\n {2}good for: checks a change against its tests\n {2}may: read\n {2}models: brain-a, brain-b\n {2}sees: folded\n/);
    const edit = await run(["library", "agents", "edit", "qa", "--models", "brain-c", "--tools-off", "browser,web", "--json"]);
    assert.equal(edit.code, EXIT.ok, edit.text);
    assert.deepEqual(JSON.parse(edit.out.join("\n")).models, ["brain-c"]);
    card = (await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "qa");
    assert.deepEqual([card.models, card.toolsOff, card.sees.view], [["brain-c"], ["browser", "web"], "folded"], "what it sees kept");
    const piped = await run(["library", "agents", "edit", "qa", "--json-stdin"], JSON.stringify({ sees: { view: "none", running: true } }));
    assert.equal(piped.code, EXIT.ok, piped.text);
    assert.deepEqual((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "qa").sees, { view: "none", running: true, changes: null });
    assert.equal((await run(["library", "agents", "edit", "qa"])).code, EXIT.usage, "an edit names what changes");
    // (fails before: yes — `--may-run none` saved a command named none)
    await run(["library", "agents", "edit", "qa", "--may-run", "npm test"]);
    assert.equal((await run(["library", "agents", "add", "qa-copy", "--from", "qa", "--may-run", "none"])).code, EXIT.ok);
    assert.deepEqual((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "qa-copy").mayRun, [], "a copy with none");
    await run(["library", "agents", "remove", "qa-copy", "--yes"]);
    await run(["library", "agents", "edit", "qa", "--may-run", "none"]);
    assert.deepEqual((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "qa").mayRun, []);
    // (fails before: yes — the review of 12-07: `--models none` saved a model named none)
    assert.equal((await run(["library", "agents", "edit", "qa", "--models", "none"])).code, EXIT.ok);
    assert.deepEqual((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "qa").models, [], "none: the chat's model");
    await run(["library", "agents", "edit", "qa", "--models", "brain-c"]);
    // (fails before: yes — the list was written back whole, a gone agent's tag with it, which the route refuses; the
    // second read of x81b)
    const on = await run(["library", "agents", "use", "qa", "on"]);
    assert.equal(on.code, EXIT.ok, on.text);
    assert.ok((await read("/agents")).ask.includes("qa"));
    assert.ok(!(await read("/agents")).ask.includes("ghost"), "a gone agent's tag is let go, as the page lets it go");
    assert.match((await run(["library", "agents"])).out.join("\n"), /\n@qa +QA +read +brain-c +yours +may use/);
    await run(["library", "agents", "use", "qa", "off"]);
    assert.ok(!(await read("/agents")).ask.includes("qa"));
    assert.match((await run(["library", "agents", "use", "builder", "on"])).out.join("\n"), /can always use @builder/);
    const asks = await run(["library", "agents", "remove", "qa"]);
    assert.equal(asks.code, EXIT.needsPerson, "a removal asks first");
    assert.match(asks.text, /add --yes/);
    const shipped = await run(["library", "agents", "remove", "reviewer", "--yes"]);
    assert.equal(shipped.code, EXIT.usage);
    assert.match(shipped.text, /ships with Filament and stays/);
    const gone = await run(["library", "agents", "remove", "qa", "--yes"]);
    assert.equal(gone.code, EXIT.ok, gone.text);
    assert.ok(!(await read("/agents")).saved.some((/** @type {any} */ c) => c.tag === "qa"));
    assert.equal((await run(["library", "agents", "show", "nobody"])).code, EXIT.usage);
    assert.equal((await run(["library", "nothing"])).code, EXIT.usage);
  });

  // (fails before: yes — the plan's p9: no command listed, made or changed an orchestrator, and `library teams` named
  // what had gone)
  test("orchestrators: listed apart from the worker agents, one made with its workers' models and whom they may ask, shown, changed, never used as a worker, and removed", async () => {
    const list = await run(["library", "agents"]);
    assert.equal(list.code, EXIT.ok, list.text);
    const text = list.out.join("\n");
    assert.doesNotMatch(text.split("\nOrchestrators:")[0], /@orchestrator|@bughunter/, "the worker table holds no orchestrator");
    assert.match(text, /\nOrchestrators: pick it in the model picker's Orchestrators tab, or: filament set model\.meta <tag> --chat <id>\nTAG +NAME +MAY +RUNS ON +WORKERS RUN ON +SIDE BY SIDE +WHOSE\n/);
    assert.match(text, /\n@orchestrator +Orchestrator +edit +the chat's own +the chat's list, else each worker's card +yes +Filament/);
    assert.match(text, /\n@bughunter +Bug Hunter +read +/);
    const json = JSON.parse((await run(["library", "agents", "--json"])).out.join("\n"));
    assert.ok(json.orchestrators.some((/** @type {any} */ c) => c.tag === "orchestrator") && !json.agents.some((/** @type {any} */ c) => c.meta), "JSON splits them too");
    const add = await run(["library", "agents", "add", "@lead", "--orchestrator", "--name", "Lead", "--good-for", "plans and checks a build", "--thinks", "You lead.", "--may", "edit", "--models", "brain-a", "--workers-models", "brain-b,brain-c", "--ask", "none", "--parallel", "off"]);
    assert.equal(add.code, EXIT.ok, add.text);
    assert.equal(add.out.join("\n"), "Saved @lead — Lead.\nAn orchestrator: pick it in the model picker's Orchestrators tab, or: filament set model.meta lead --chat <id>.");
    let card = (await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "lead");
    assert.deepEqual([card.meta, card.models, card.workers.models, card.workers.ask, card.workers.parallelize], [true, ["brain-a"], ["brain-b", "brain-c"], [], false]);
    const show = await run(["library", "agents", "show", "lead"]);
    assert.match(show.out.join("\n"), /^@lead — Lead \(yours\), an orchestrator\n {2}pick it in the model picker's Orchestrators tab, or: filament set model\.meta lead --chat <id>\n {2}good for: plans and checks a build\n {2}may: edit\n {2}runs on: brain-a\n {2}workers run on: brain-b, brain-c\n {2}workers it may ask: none\n {2}workers that change files run side by side: each on the chat's card first\n/);
    const edit = await run(["library", "agents", "edit", "lead", "--parallel", "on", "--ask", "reviewer,builder"]);
    assert.equal(edit.code, EXIT.ok, edit.text);
    card = (await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "lead");
    assert.deepEqual([card.workers.parallelize, card.workers.ask, card.workers.models], [true, ["reviewer", "builder"], ["brain-b", "brain-c"]], "the workers' models kept");
    assert.equal((await run(["library", "agents", "edit", "lead", "--ask", "default"])).code, EXIT.ok);
    assert.equal((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "lead").workers.ask, null, "default: the chat's list");
    // (fails before: yes — a per-worker speed disappeared from the CLI's view of the orchestrator)
    const speeds = await run(["library", "agents", "edit", "lead", "--json-stdin"], JSON.stringify({
      workers: { byCard: { reviewer: [{ model: "codex/astra", effort: "high", codexSpeed: "standard" }] } },
    }));
    assert.equal(speeds.code, EXIT.ok, speeds.text);
    assert.match((await run(["library", "agents", "show", "lead"])).out.join("\n"), /@reviewer on codex\/astra \(high\) · Codex speed standard/);
    const used = await run(["library", "agents", "use", "lead", "on"]);
    assert.equal(used.code, EXIT.usage, used.text);
    assert.match(used.text, /@lead is an orchestrator: it leads a chat and is never asked as a worker/);
    assert.ok(!(await read("/agents")).ask.includes("lead"));
    assert.equal((await run(["library", "teams"])).code, EXIT.usage, "Teams went");
    // (fails before: yes — the review of p9: a flag typed with no value was dropped and the command said it saved, a new
    // orchestrator from here only read where Library's editor starts one that edits, and its workers' models that cannot
    // run were said nowhere)
    const bare = await run(["library", "agents", "add", "lead2", "--orchestrator", "--name", "Lead 2", "--good-for", "leads", "--parallel"]);
    assert.deepEqual([bare.code, bare.text], [EXIT.usage, "filament library: --parallel takes on or off"]);
    assert.ok(!(await read("/agents")).saved.some((/** @type {any} */ c) => c.tag === "lead2"), "nothing saved");
    assert.equal((await run(["library", "agents", "edit", "lead", "--ask", "--json"])).code, EXIT.usage, "--ask before another flag");
    // (fails before: yes — the review of the p8/p9 fixes: a bare --from made a card of nothing copied)
    const bareFrom = await run(["library", "agents", "add", "lead3", "--name", "Lead 3", "--good-for", "leads", "--from"]);
    assert.deepEqual([bareFrom.code, bareFrom.text], [EXIT.usage, "filament library: --from takes the tag of the agent to copy"]);
    assert.ok(!(await read("/agents")).saved.some((/** @type {any} */ c) => c.tag === "lead3"), "nothing saved");
    const plain = await run(["library", "agents", "add", "lead2", "--orchestrator", "--name", "Lead 2", "--good-for", "leads", "--workers-models", "nowhere-model"]);
    assert.equal(plain.code, EXIT.ok, plain.text);
    assert.match(plain.text, /\nIts workers' models cannot run now: /);
    assert.equal((await read("/agents")).saved.find((/** @type {any} */ c) => c.tag === "lead2").may, "edit", "as Library's New orchestrator… starts it");
    assert.equal((await run(["library", "agents", "remove", "lead2", "--yes"])).code, EXIT.ok);
    const gone = await run(["library", "agents", "remove", "lead", "--yes"]);
    assert.equal(gone.code, EXIT.ok, gone.text);
    assert.ok(!(await read("/agents")).saved.some((/** @type {any} */ c) => c.tag === "lead"));
  });

  test("a list is typed as names with commas or as JSON", () => {
    assert.deepEqual(listOf("a, b,,c"), ["a", "b", "c"]);
    assert.deepEqual(listOf('["npm test", "npm run lint"]'), ["npm test", "npm run lint"]);
    assert.throws(() => listOf("[1, 2]"), /a list is strings/);
  });
});

// @ts-check
// What recall reaches: a chat's own project's memory and what holds in every project, never another project's unless a
// search asks for every project's, where each line of another project names it; and what a briefing shows only in part
// (a claim a curator's dossier line cites in the curator's words) stays recall's to serve whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./fixtures/memory-world.mjs";
import { executeMemoryTool } from "../src/app/memory-tools.js";

const ALPHA = "C:\\evals\\alpha";
const BETA = "C:\\evals\\beta";
/** A search's result ids and projects, as the model's tool answers. @param {string} out */
const results = (out) => JSON.parse(out).results.map((/** @type {any} */ r) => ({ id: r.id, project: r.project }));
/** A whole memory id, including dossier citations. A random session id can contain "i1".
 * @param {string} text @param {string} id */
const hasClaim = (text, id) => text.match(/\bi\d+\b/g)?.includes(id) ?? false;
/** The newest message a request carried, its memory block included. @param {any} r */
const newest = (r) => {
  const m = r.body.messages.at(-1);
  return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
};

// (fails before: yes — `retrieve` crossed projects unless the caller was confined: another project's claim and the words
// typed in its sessions reached this project's briefing, turn block and sub-agent brief, with nothing naming them)
test("a memory of one project stays out of another's briefing, turn block, sub-agent brief and quoted words; what holds in every project comes", () =>
  world({ cwd: ALPHA }, async (w) => {
    const typed = await w.session("alpha-1").send("the kestrel exporter writes its batches to the cold bucket every hour");
    const alpha = typed.sit.project.id;
    const far = (await w.svc.scope({ role: "owner", project: alpha }).remember("The kestrel exporter writes its batches to the cold bucket every hour.", { kind: "fact" })).id;
    const everywhere = (await w.svc.scope({ role: "owner" }).remember("The kestrel exporter is what the user calls any batch export job.", { kind: "fact" })).id;
    await w.settle();
    // Its own project still reaches it: the claim is recallable at all.
    const home = await w.session("alpha-2").send("where does the kestrel exporter write its batches?");
    assert.ok(home.seen.includes(`[${far} fact`), `its own project's recall: ${home.seen}`);
    const beta = w.session("beta-1", { cwd: BETA });
    const first = await beta.send("where does the kestrel exporter write its batches?");
    const pid = first.sit.project.id;
    assert.notEqual(pid, alpha);
    assert.ok(!hasClaim(first.seen, far) && !first.seen.includes("cold bucket"), `another project's claim, in the briefing: ${first.seen}`);
    assert.ok(!first.seen.includes(`[s:${typed.prep.chain}:`), "nor the words typed in its sessions");
    assert.ok(first.seen.includes(`[${everywhere} fact`), `what holds in every project: ${first.seen}`);
    const second = await beta.send("and how often does the kestrel exporter write its batches to a bucket?");
    assert.ok(!hasClaim(newest(second.r), far) && !newest(second.r).includes(`s:${typed.prep.chain}:`) && !newest(second.r).includes("cold bucket"), `another project's, in the turn block: ${newest(second.r)}`);
    // A sub-agent's brief, with no briefing riding beside it: what the task matches, its project's and everywhere's.
    const brief = await w.svc.scope({ role: "agent", project: pid }).brief({ purpose: "subagent", task: "find where the kestrel exporter writes its batches" });
    assert.ok(!hasClaim(brief.text, far) && !brief.text.includes(`s:${typed.prep.chain}:`) && !brief.text.includes("cold bucket"), `another project's, in a sub-agent's brief: ${brief.text}`);
    assert.ok(brief.text.includes(`[${everywhere} fact`), brief.text);
  }));

// (fails before: yes — a search crossed projects unless asked not to (`project_only`), and no result named its project)
test("the search tool keeps to its project and what holds in every project; it crosses only when all_projects asks, each result of another project naming it", () =>
  world({ cwd: ALPHA }, async (w) => {
    const alpha = (await w.session("alpha-1").send("hello")).sit.project.id;
    const far = (await w.svc.scope({ role: "owner", project: alpha }).remember("The heron queue drains at noon in alpha.", { kind: "fact" })).id;
    const first = await w.session("beta-1", { cwd: BETA }).send("hello");
    const pid = first.sit.project.id;
    const mine = (await w.svc.scope({ role: "owner", project: pid }).remember("The heron queue drains every night at two.", { kind: "fact" })).id;
    const everywhere = (await w.svc.scope({ role: "owner" }).remember("The heron queue is the user's name for any job queue.", { kind: "fact" })).id;
    await w.settle();
    const model = w.svc.scope({ role: "model", project: pid, chain: first.prep.chain, turn: first.prep.turn });
    const kept = results(await executeMemoryTool(model, "filament_memory_search", { query: "heron queue drains", limit: 30 }));
    assert.deepEqual(kept.filter((r) => r.id.startsWith("i")).map((r) => r.id).sort(), [mine, everywhere].sort(), "unasked: its own and what holds everywhere");
    const all = results(await executeMemoryTool(model, "filament_memory_search", { query: "heron queue drains", limit: 30, all_projects: true }));
    assert.deepEqual(all.find((r) => r.id === far), { id: far, project: "alpha" }, "asked: another project's, named");
    assert.deepEqual([all.find((r) => r.id === mine)?.project, all.find((r) => r.id === everywhere)?.project], [undefined, undefined], "its own and everywhere's name none");
    // An argument that is not true asks for nothing.
    assert.ok(!results(await executeMemoryTool(model, "filament_memory_search", { query: "heron queue drains", all_projects: "yes" })).some((r) => r.id === far));
  }));

// (fails before: yes — the archive's own pass, which finds what the engine holds no copy of, read the asker's project
// alone: what holds in every project never came, and a search of every project's kept to the asker's)
test("where the engine holds no copy, the archive's own pass reaches the same: its project's and what holds in every project, every project's where asked", () =>
  world({ cwd: ALPHA }, async (w) => {
    w.failOps(["remember"]);
    const alpha = (await w.session("alpha-1").send("hello")).sit.project.id;
    const far = (await w.svc.scope({ role: "owner", project: alpha }).remember("The plover index rebuilds at noon in alpha.", { kind: "fact" })).id;
    const first = await w.session("beta-1", { cwd: BETA }).send("hello");
    const pid = first.sit.project.id;
    const mine = (await w.svc.scope({ role: "owner", project: pid }).remember("The plover index rebuilds every night at two.", { kind: "fact" })).id;
    const everywhere = (await w.svc.scope({ role: "owner" }).remember("The plover index is the user's name for any search index rebuild.", { kind: "fact" })).id;
    await w.settle();
    const model = w.svc.scope({ role: "model", project: pid, chain: first.prep.chain, turn: first.prep.turn });
    const kept = results(await executeMemoryTool(model, "filament_memory_search", { query: "plover index rebuilds", limit: 30 }));
    assert.deepEqual(kept.filter((r) => r.id.startsWith("i")).map((r) => r.id).sort(), [mine, everywhere].sort(), "unasked: its own and what holds everywhere");
    const all = results(await executeMemoryTool(model, "filament_memory_search", { query: "plover index rebuilds", limit: 30, all_projects: true }));
    assert.deepEqual(all.filter((r) => r.id.startsWith("i")).map((r) => r.id).sort(), [far, mine, everywhere].sort(), "asked: every project's");
    assert.deepEqual(all.find((r) => r.id === far), { id: far, project: "alpha" }, "another project's, named");
  }));

// (fails before: yes — a chat in no folder was recalled the memory of every project, and of every other chat in none)
test("a chat in no folder is recalled what holds in every project alone: neither another folderless chat's memory nor any project's", () =>
  world({ cwd: ALPHA }, async (w) => {
    const loose = await w.session("loose-1", { cwd: null }).send("the osprey importer reads the inbox folder at dawn");
    assert.equal(loose.sit.project.id, "none");
    const none = (await w.svc.scope({ role: "owner", project: "none" }).remember("The osprey importer reads the inbox folder at dawn.", { kind: "fact" })).id;
    const alpha = (await w.svc.scope({ role: "owner", project: (await w.session("alpha-1").send("hello")).sit.project.id }).remember("The osprey importer in alpha reads the inbox folder at noon.", { kind: "fact" })).id;
    const everywhere = (await w.svc.scope({ role: "owner" }).remember("The osprey importer is the user's name for any mail import.", { kind: "fact" })).id;
    await w.settle();
    const other = await w.session("loose-2", { cwd: null }).send("when does the osprey importer read the inbox folder?");
    assert.ok(!other.seen.includes(`s:${loose.prep.chain}:`), other.seen);
    for (const id of [none, alpha]) assert.ok(!hasClaim(other.seen, id), `${id} in a folderless chat's recall: ${other.seen}`);
    assert.ok(other.seen.includes(`[${everywhere} fact`), other.seen);
    // Asked for every project's, its search names each line's: a folderless chat's as one in no folder.
    const model = w.svc.scope({ role: "model", project: "none", chain: other.prep.chain });
    const all = results(await executeMemoryTool(model, "filament_memory_search", { query: "osprey importer inbox", limit: 30, all_projects: true }));
    assert.deepEqual([all.find((r) => r.id === none)?.project, all.find((r) => r.id === alpha)?.project], ["(no folder)", "alpha"], JSON.stringify(all));
  }));

// (fails before: yes — a chat in no folder searched the words typed in every project's sessions and in every chat in
// none, then quoted none of them: each was read only to be thrown away)
test("a chat in no folder reads no session's words for its recall, none being its memory; a chat in a folder reads its project's alone", () =>
  world({ cwd: ALPHA }, async (w) => {
    const typed = await w.session("alpha-1").send("the egret mirror syncs the release folder at dusk");
    await w.session("loose-1", { cwd: null }).send("the egret mirror syncs the release folder at dusk");
    /** @type {(string | null)[]} */
    const searched = [];
    const searchInputs = w.svc.archive.searchInputs.bind(w.svc.archive);
    w.svc.archive.searchInputs = (/** @type {string} */ q, /** @type {any} */ o) => (searched.push(o?.project ?? null), searchInputs(q, o));
    const loose = await w.session("loose-2", { cwd: null }).send("when does the egret mirror sync the release folder?");
    assert.deepEqual(searched, [], "no session's words read");
    assert.ok(!/\[s:/.test(loose.seen), loose.seen);
    const home = await w.session("alpha-2").send("when does the egret mirror sync the release folder?");
    assert.ok(searched.length && searched.every((p) => p === typed.sit.project.id), `its project's alone: ${JSON.stringify(searched)}`);
    assert.ok(home.seen.includes(`[s:${typed.prep.chain}:`), `its project's words quoted: ${home.seen}`);
  }));

// (fails before: yes — the learner was handed every claim the session was shown, another project's from a search too,
// and could file evidence or a suspicion on it from a session that knows nothing of that project)
test("the learner judges the claims its session was shown of its own project and every project's, never another project's", () =>
  world({ cwd: ALPHA }, async (w) => {
    const alpha = (await w.session("alpha-1").send("hello")).sit.project.id;
    const far = (await w.svc.scope({ role: "owner", project: alpha }).remember("The wren cache holds a day of renders.", { kind: "fact" })).id;
    const first = await w.session("beta-1", { cwd: BETA }).send("hello");
    const mine = (await w.svc.scope({ role: "owner", project: first.sit.project.id }).remember("The wren cache holds an hour of renders.", { kind: "fact" })).id;
    const everywhere = (await w.svc.scope({ role: "owner" }).remember("The wren cache is the user's name for any render cache.", { kind: "fact" })).id;
    // What an agent's search over MCP that asked for every project's showed the session.
    w.svc.brain.noteShown(first.prep.chain, "search", [far, mine, everywhere], "a search");
    const judged = w.svc.brain.shownClaims(first.prep.chain).map((/** @type {any} */ c) => `i${c.id}`);
    assert.deepEqual(judged.sort(), [mine, everywhere].sort());
  }));

// (fails before: yes — every claim a dossier line cited was kept out of recall for the whole session, though the line
// carried the curator's words, not the claim's; and its use was judged against the curator's words)
test("a claim a dossier line only cites comes up in turn recall whole, one the briefing placed whole does not; the cited one is still logged as shown and judged used by its own words", () =>
  world({}, async (w) => {
    const { sit } = await w.session("warm").send("hello");
    const pid = sit.project.id;
    const owner = w.svc.scope({ role: "owner", project: pid });
    const cited = (await owner.remember("The heron worker retries a failed upload four times, then parks it in the dead-letter bin.", { kind: "fact" })).id;
    await w.settle();
    w.svc.archive.dossiers.add({ projectId: pid, sections: [{ title: "Facts", lines: [{ text: "Uploads are retried, then parked.", cites: [cited] }] }], cites: [Number(cited.slice(1))], basis: "test" });
    // Written after the dossier's version: the briefing places it whole, as one that earned its place since.
    await new Promise((r) => setTimeout(r, 5));
    const whole = (await owner.remember("The heron worker logs each parked upload to the audit table.", { kind: "fact" })).id;
    await w.settle();
    const s = w.session("s");
    const first = await s.send("hello", { reply: "The heron worker retries a failed upload four times." });
    assert.ok(first.seen.includes(`- Uploads are retried, then parked. [${cited}]`), first.seen);
    assert.ok(first.seen.includes(`[${whole} fact`), first.seen);
    assert.ok(!first.seen.includes("four times"), "the curator's words, not the claim's");
    const shown = /** @type {any[]} */ (w.svc.archive.db.prepare("SELECT j.memory_id AS id, j.used AS used FROM injection_ids j JOIN injections i ON i.id = j.injection_id WHERE i.request_id = ? AND i.kind = 'briefing'").all(first.requestId));
    assert.deepEqual(shown.filter((r) => r.id === cited).map((r) => r.used), [1], `logged as shown, and used by its own words: ${JSON.stringify(shown)}`);
    const second = await s.send("how many times does the heron worker retry a failed upload before it parks it?");
    const block = newest(second.r);
    assert.ok(block.includes(`[${cited} fact`), `the cited claim, whole: ${block}`);
    assert.ok(!block.includes(`[${whole} fact`), `the one placed whole, not again: ${block}`);
    // A sub-agent's brief beside that briefing: the cited claim whole when its task matches it, the briefing's dossier
    // line and what it placed whole not said twice.
    const brief = await w.svc.scope({ role: "agent", project: pid, chain: first.prep.chain }).brief({ purpose: "subagent", task: "make the heron worker retry a failed upload fewer times" });
    assert.ok(brief.text.includes(`[${cited} fact`), brief.text);
    assert.ok(!brief.text.includes("Uploads are retried, then parked.") && !brief.text.includes(`[${whole} `), brief.text);
  }));

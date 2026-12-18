// A dossier line says how old it is (t-dossier-age). A curator's line gave no day, and one that rests on past sessions
// alone was never weighed for age: "Current work and open threads" read "the session finished x20's code, then paused at
// a checkpoint [s:<id>]" two weeks on as the state now, though memory lines elsewhere in the briefing carry their day.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryBrain, dateOf, signalsOf } from "../src/services/memory/brain.js";
import { Archive } from "../src/services/memory/archive.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const dir = mkdtempSync(join(tmpdir(), "memory-dossier-age-"));
/** @type {any[]} */
const opened = [];
after(() => {
  for (const a of opened) a.close();
  removeTreeSync(dir);
});

const HOME = join(tmpdir(), "dossier-age-app");
const DAY = 86400000;
// Noon on a fixed day, so "today" and "two weeks ago" are each one calendar day wherever the test runs.
const NOW = new Date(2026, 10, 30, 12).getTime();

/**
 * A project two weeks on: a session that ended two weeks ago and one two days ago, a fact made two weeks ago, one made
 * then and said again today by another session, an open thread made two weeks ago, the curator's version written with
 * the given sections, and this session today. The archive and the brain run on one clock, set back for the past.
 * @param {string} name @param {(w: { old: string, recent: string, stale: string, renewed: string, thread: string }) => { title: string, lines: { text: string, cites: string[] }[] }[]} sections
 */
const world = (name, sections) => {
  let clock = NOW - 14 * DAY;
  const archive = /** @type {any} */ (new Archive({ file: join(dir, `${name}.db`), now: () => clock }));
  opened.push(archive);
  const old = archive.chainForKey(`${name}-old`, { cwd: HOME });
  archive.setTitle(old.id, "the remote access work");
  archive.setState(old.id, { summary: "finished x20's code, then paused at a checkpoint" });
  const pid = old.project_id;
  const stale = archive.items.add({ projectId: pid, kind: "fact", text: "The build output goes to out/dist.", status: "confirmed", importance: 0.8 });
  const renewed = archive.items.add({ projectId: pid, kind: "fact", text: "Releases go out on Thursdays.", status: "confirmed", importance: 0.8 });
  const thread = archive.items.add({ projectId: pid, kind: "thread", text: "The x20 review waits on its last test.", importance: 0.7 });
  clock = NOW - 2 * DAY;
  const recent = archive.chainForKey(`${name}-recent`, { cwd: HOME });
  archive.setTitle(recent.id, "the docs work");
  archive.setState(recent.id, { summary: "rewrote the guide's memory chapter, its review still open" });
  clock = NOW;
  // Said again today by another session: renewed today.
  archive.items.note(renewed.id, "evidence", { by: "learner", detail: { chain: recent.id } });
  const ids = { old: `s:${old.id}`, recent: `s:${recent.id}`, stale: `i${stale.id}`, renewed: `i${renewed.id}`, thread: `i${thread.id}` };
  archive.dossiers.add({ projectId: pid, sections: sections(ids), cites: [stale.id, renewed.id, thread.id], basis: "a test's" });
  const me = archive.chainForKey(`${name}-me`, { cwd: HOME });
  const brain = new MemoryBrain({ archive, now: () => clock, getConfig: () => ({ enabled: true, autopilot: { briefingTokens: 4500 } }) });
  const brief = () =>
    brain.buildBriefing({
      chain: archive.getChain(me.id),
      sit: { project: { id: pid, name: "app", cwd: HOME }, newest: "hello", key: `${name}-me` },
      signals: signalsOf("hello"),
    });
  return { archive, brain, pid, ids, ended: { old: archive.lastAt(old.id), recent: archive.lastAt(recent.id) }, brief };
};

/** The lines of a dossier's section, from its title to the next. @param {string} text @param {string} title */
const section = (text, title) => {
  const at = text.indexOf(`\n${title}:\n`);
  if (at < 0) return [];
  return text.slice(at + title.length + 3).split("\n").filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith("- ")));
};

// (fails before: yes — a curator's line ended with its cites alone, "[s:<id>]" or "[i<n>]", whatever their age, so a
// line written from a session two weeks gone read as the state now)
test("a dossier line says the day of the newest memory or session it rests on, and none when that is today", async () => {
  const w = world("dated", (ids) => [
    {
      title: "Facts",
      lines: [
        { text: "The build output goes to out/dist.", cites: [ids.stale] },
        { text: "Releases go out on Thursdays.", cites: [ids.renewed] },
        { text: "The remote access work finished x20's code.", cites: [ids.old] },
        { text: "Releases go out on Thursdays, and the remote access work finished x20's code.", cites: [ids.renewed, ids.old] },
      ],
    },
  ]);
  const twoWeeks = dateOf(NOW - 14 * DAY);
  assert.equal(dateOf(w.ended.old), twoWeeks, "the old session ended two weeks ago");
  const out = await w.brief();
  assert.deepEqual(
    section(out.text, "Facts"),
    [
      `- The build output goes to out/dist. [${w.ids.stale} · ${twoWeeks}]`,
      `- Releases go out on Thursdays. [${w.ids.renewed}]`,
      `- The remote access work finished x20's code. [${w.ids.old} · ${twoWeeks}]`,
      `- Releases go out on Thursdays, and the remote access work finished x20's code. [${w.ids.renewed}, ${w.ids.old}]`,
    ],
    out.text,
  );
  assert.match(out.text, /The project's dossier \(v1, [\d-]+; each line ends with the memories it rests on and the day of the newest, unless today\):/);
});

// (fails before: yes — a line on the work under way that rested on sessions alone showed whatever their age: "finished
// x20's code, then paused at a checkpoint" two weeks on, and no session ever renews a version the curator wrote)
test("a line on the work under way that rests on sessions alone is held back once the newest ended more than a week ago", async () => {
  const w = world("lapsed", (ids) => [
    { title: "Facts", lines: [{ text: "The remote access work finished x20's code.", cites: [ids.old] }] },
    {
      title: "Current work and open threads",
      lines: [
        { text: "The remote access work finished x20's code, then paused at a checkpoint.", cites: [ids.old] },
        { text: "The docs work rewrote the guide's memory chapter; its review is still open.", cites: [ids.recent] },
        { text: "The x20 review waits on its last test, as the remote access work left it.", cites: [ids.thread, ids.old] },
        { text: "The remote access work paused at a checkpoint; the docs work's review is still open.", cites: [ids.old, ids.recent] },
      ],
    },
  ]);
  const out = await w.brief();
  const twoWeeks = dateOf(NOW - 14 * DAY);
  const twoDays = dateOf(w.ended.recent);
  assert.equal(twoDays, dateOf(NOW - 2 * DAY));
  assert.deepEqual(
    section(out.text, "Current work and open threads"),
    [
      // Ended two days ago: within the week, said with its day.
      `- The docs work rewrote the guide's memory chapter; its review is still open. [${w.ids.recent} · ${twoDays}]`,
      // An open thread beside it fades on its own (confidenceOf): the line stays, with its newest basis's day.
      `- The x20 review waits on its last test, as the remote access work left it. [${w.ids.thread}, ${w.ids.old} · ${twoWeeks}]`,
      // The newest of its sessions ended within the week.
      `- The remote access work paused at a checkpoint; the docs work's review is still open. [${w.ids.old}, ${w.ids.recent} · ${twoDays}]`,
    ],
    out.text,
  );
  // Another section's line on the same session only says its day: a fact a session settled does not lapse with it.
  assert.deepEqual(section(out.text, "Facts"), [`- The remote access work finished x20's code. [${w.ids.old} · ${twoWeeks}]`], out.text);
  // The session itself is still among the recent ones, with its day.
  assert.match(out.text, new RegExp(`- session ${w.ids.old.slice(2)} "the remote access work" — ${twoWeeks} — `), out.text);
  // The Memory page reads the dossier as a session would, and says how many lines it held back.
  const d = /** @type {any} */ (w.brain.dossierOf(w.pid));
  assert.equal(d.lapsed, 1);
  assert.equal(d.hidden, 0);
  assert.ok(!d.text.includes("then paused at a checkpoint"), d.text);
});

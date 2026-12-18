// @ts-check
// Each release says what it brings, in plain words (the owner's of 12-11: "changelogs talking about features added or
// things changed ... simple and easy to grasp for anyone"): CHANGELOG.md's part under `## <version>`, which
// scripts/release-notes.mjs reads and the Build workflow puts at the top of the release's notes, stopping a tag's run
// where the version has none (test/build-workflow.test.js).
// (fails before: yes — there was no changelog, and a release's notes named its files alone)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CHANGELOG, notesOf, unwrapped } from "../scripts/release-notes.mjs";
import { NODE } from "./helpers/runtime.js";

const SCRIPT = fileURLToPath(new URL("../scripts/release-notes.mjs", import.meta.url));

test("a version's part is what stands under its heading, up to the next version's", () => {
  const text = "# What's new\n\nIntro.\n\n## 1.2.0\n\n### New\n\n- A thing.\n\n## 1.1.0\n\n- Older.\n";
  assert.equal(notesOf(text, "1.2.0"), "### New\n\n- A thing.");
  assert.equal(notesOf(text, "1.1.0"), "- Older.", "the last one runs to the end");
  assert.equal(notesOf(text.replace(/\n/g, "\r\n"), "1.2.0"), "### New\n\n- A thing.", "a checkout with Windows line ends");
  assert.equal(notesOf(text, "1.2"), "", "a heading is the version whole, never a part of one");
  assert.equal(notesOf(text, "1.3.0"), "", "a version it names nowhere");
  assert.equal(notesOf("## 1.2.0\n\n  \n## 1.1.0\n- Older.\n", "1.2.0"), "", "a heading with nothing under it says nothing");
});

// (fails before: yes — GitHub breaks a release's lines where its text does, so each wrapped bullet broke mid-sentence)
test("the notes go out with each paragraph and bullet on one line; headings, tables and code as they are", () => {
  const text = "### New\n\n- **A thing.** It does\n  what it says.\n- Another.\n\nA paragraph\nwrapped.\n\n| a | b |\n| - | - |\n\n```\nkeep\nthese\n```\n1. One\n   more.";
  assert.equal(
    unwrapped(text),
    "### New\n\n- **A thing.** It does what it says.\n- Another.\n\nA paragraph wrapped.\n\n| a | b |\n| - | - |\n\n```\nkeep\nthese\n```\n1. One more.",
  );
});

test("CHANGELOG.md says what this version brings, so its release can go out", async () => {
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const notes = notesOf(await readFile(CHANGELOG, "utf8"), version);
  assert.ok(notes, `CHANGELOG.md has a part under "## ${version}"`);
  assert.doesNotMatch(notes, /^## /m, "its own headings sit under the version's");
});

test("run as a program: the part, or why there is none and a failure", () => {
  const ok = spawnSync(NODE, [SCRIPT, "0.9.91"], { encoding: "utf8" });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^### New\n/);
  assert.match(ok.stdout, /\n- \*\*Grok Build 2\.0\.\*\* [^\n]+ read at once\.\n/, "a bullet on one line");
  const none = spawnSync(NODE, [SCRIPT, "0.0.0-none"], { encoding: "utf8" });
  assert.equal(none.status, 1);
  assert.equal(none.stdout, "");
  assert.match(none.stderr, /CHANGELOG\.md says nothing of 0\.0\.0-none: write its part, under "## 0\.0\.0-none"/);
  assert.equal(spawnSync(NODE, [SCRIPT], { encoding: "utf8" }).status, 1, "no version named");
});

// @ts-check
// A chat's instruction files are told in its prompt as they were when the prompt was written, until its next
// compaction; one edited meanwhile is told on the person's next message, once, and kept with it. Before, every turn read
// the files from disk again: an AGENTS.md the agent edited, a pull, a CLAUDE.md another tool wrote — the system prompt
// moved and the provider wrote the whole chat to its cache again (the cache audit's finding, sa_c7723f15; the owner's
// of 11-07: nothing like these should break the cache).
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, anthropicReply } from "./helpers/app.js";
import { countedUpstream } from "./helpers/counted-upstream.js";
import { removeDirs } from "./helpers/wait.js";
import { instructionsChanged } from "../src/app/agent/instructions.js";

describe("instruction files held until a compaction", () => {
  /** @type {Awaited<ReturnType<typeof countedUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** @type {string} */
  let root;
  /** Another folder the loop may work in, for a chat moved there. @type {string} */
  let other;
  /** A folder with rules of Claude Code's kind (n5). @type {string} */
  let ruled;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-instr-frozen-"));
    other = mkdtempSync(join(tmpdir(), "filament-instr-moved-"));
    ruled = mkdtempSync(join(tmpdir(), "filament-instr-rules-"));
    writeFileSync(join(root, "AGENTS.md"), "Rule one: answer in English.\n");
    up = await countedUpstream(async (c) => {
      if (c.kind !== "anthropic") return undefined;
      if (!(c.body?.tools || []).length) return anthropicReply("A title", { model: "brain-model" });
      if (JSON.stringify(c.body.messages.at(-1)).includes("Fails now")) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "refused for the test" } } };
      return anthropicReply("", { model: "brain-model", blocks: [{ type: "text", text: "ok" }] });
    });
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
        cfg.memory.autopilot = { enabled: false };
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root, other, ruled], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await up?.close();
    await removeDirs(shim?.dataDir, root, other, ruled);
  });
  /** A new chat in `cwd`, and its send: one that must go through, or one let fail (`ok` false). @param {string} cwd */
  const chat = async (cwd) => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd, model: "agent/brain-model", preset: "plain" } });
    assert.equal(created.status, 200, await created.clone().text());
    const id = String((await created.json()).id);
    const send = async (/** @type {string} */ content, ok = true) => {
      const r = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { stream: false, content } });
      if (ok) assert.equal(r.status, 200, await r.clone().text());
      else await r.text();
      return r;
    };
    return { id, send };
  };

  /** A turn's first request, by the words of its message. @param {string} words @returns {any} */
  const first = (words) => {
    const c = up.received.find((x) => (x.body?.tools || []).length && JSON.stringify(x.body.messages.at(-1)).includes(words));
    assert.ok(c, words);
    return c.body;
  };
  /** @param {any} body */
  const sys = (body) => (Array.isArray(body.system) ? body.system.map((/** @type {any} */ b) => b.text).join("") : String(body.system || ""));
  /** @param {any} body @returns {string[]} */
  const lastTexts = (body) => {
    const last = body.messages.at(-1);
    return Array.isArray(last?.content) ? last.content.filter((/** @type {any} */ b) => b?.type === "text").map((/** @type {any} */ b) => String(b.text)) : [String(last?.content ?? "")];
  };
  const bare = (/** @type {any} */ x) => JSON.parse(JSON.stringify(x, (k, v) => (k === "cache_control" ? undefined : v)));

  // (fails before: yes — the second turn's system prompt read the edited AGENTS.md, and the first turn's cache was gone)
  test("an AGENTS.md edited mid-chat: the prompt holds, the change rides the next message once, a compaction takes it in", async () => {
    const created = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    assert.equal(created.status, 200, await created.clone().text());
    const path = `/api/sessions/${encodeURIComponent(String((await created.json()).id))}`;
    const send = async (/** @type {string} */ content) => {
      const r = await shim.api(`${path}/turns`, { method: "POST", body: { stream: false, content } });
      assert.equal(r.status, 200, await r.clone().text());
      return r;
    };
    await send(`First, hello ${"and the words around them ".repeat(400)}`);
    writeFileSync(join(root, "AGENTS.md"), "Rule two: answer in French.\n");
    const r2 = await send("Second, then");
    await send("Third, now");
    const [one, two, three] = ["First, hello", "Second, then", "Third, now"].map(first);
    assert.ok(sys(one).includes("Rule one: answer in English."));
    assert.equal(sys(two), sys(one), "the second turn's prompt is the first's, byte for byte");
    assert.equal(sys(three), sys(one));
    const note = lastTexts(two).filter((t) => t.startsWith("[Filament: AGENTS.md changed since"));
    assert.equal(note.length, 1, "the change rides the message after it");
    assert.ok(note[0].includes("It reads now:\n\nRule two: answer in French.\n]"), note[0]);
    assert.ok(!lastTexts(three).some((t) => t.includes("AGENTS.md changed since")), "told once");
    assert.deepEqual(bare(three.messages.slice(0, two.messages.length)), bare(two.messages), "and kept with that message");
    const rec = await shim.record(r2.headers.get("x-filament-request-id"));
    assert.ok(rec.changes.some((/** @type {string} */ c) => c.startsWith("agent: 1 instruction file changed since the chat's prompt was written")), rec.changes.join("\n"));
    const folded = await shim.api(`${path}/compact`, { method: "POST", body: { method: "summary" } });
    assert.equal(folded.status, 200, await folded.clone().text());
    await send("Fourth, after the summary");
    const four = first("Fourth, after the summary");
    assert.ok(sys(four).includes("Rule two: answer in French.") && !sys(four).includes("Rule one"), "a compaction writes the prompt with it");
    assert.ok(!lastTexts(four).some((t) => t.includes("AGENTS.md changed since")), "and says it no more");
  });

  // (fails before: yes — the review of 11-07: the change was marked told as the turn began, and a turn whose request
  // failed never sent it: the agent went on with the file's old text until the next compaction)
  test("a change told on a turn whose request failed is told on the next", async () => {
    const { send } = await chat(root);
    await send("One, to begin");
    writeFileSync(join(root, "AGENTS.md"), "Rule three: answer in Spanish.\n");
    await send("Fails now", false);
    await send("After the failure");
    assert.ok(lastTexts(first("After the failure")).some((t) => t.startsWith("[Filament: AGENTS.md changed since") && t.includes("Rule three")), "told on the turn that reached the model");
  });

  // (fails before: yes — the review of 11-07: the files were kept by their paths whatever folder they were read in, and a
  // chat moved to another was told each of the first folder's was gone)
  test("a chat moved to another folder reads its files there anew: nothing is told gone", async () => {
    writeFileSync(join(other, "AGENTS.md"), "Rule three: answer in Spanish.\n");
    const { id, send } = await chat(root);
    await send("Before the move");
    /** @type {any} */ (shim.app.memory).archive.mergeMeta(id, { cwd: other });
    await send("After the move");
    const after = first("After the move");
    assert.ok(!lastTexts(after).some((t) => t.includes("AGENTS.md changed since")), lastTexts(after).join("\n---\n").slice(0, 600));
    assert.ok(sys(after).includes("Rule three: answer in Spanish."));
  });

  // (fails before: yes — n5: the loop read no rules folder; and a chat kept before a name joined the list read that name
  // from disk at every turn, so an edit of it moved the prompt)
  test("a rule put in .claude/rules mid-chat moves no byte of the prompt and rides the next message; a chat kept before the folder was listed keeps it from its next turn", async () => {
    mkdirSync(join(ruled, ".claude", "rules"), { recursive: true });
    writeFileSync(join(ruled, ".claude", "rules", "style.md"), "Use tabs.\n");
    const { id, send } = await chat(ruled);
    await send("Rules one");
    writeFileSync(join(ruled, ".claude", "rules", "new.md"), "Write tests first.\n");
    await send("Rules two");
    const [one, two] = ["Rules one", "Rules two"].map(first);
    assert.ok(sys(one).includes("## .claude/rules/style.md\nUse tabs."), sys(one).slice(-400));
    assert.equal(sys(two), sys(one), "the prompt as the chat's was written");
    assert.ok(lastTexts(two).some((t) => t.startsWith("[Filament: .claude/rules/new.md appeared since") && t.includes("Write tests first.")), lastTexts(two).join("\n---\n").slice(0, 600));
    // A chat whose files were kept before the folder was listed: its next turn reads it, and keeps it from then on.
    const archive = /** @type {any} */ (shim.app.memory).archive;
    const read = archive.metaOf(id, ["instructionsRead"]).instructionsRead;
    const rules = join(ruled, ".claude", "rules");
    archive.mergeMeta(id, { loopPrefix: undefined, instructionsRead: { ...read, texts: Object.fromEntries(Object.entries(read.texts).filter(([p]) => !p.startsWith(rules))) }, instructionsTold: null });
    await send("Rules three");
    writeFileSync(join(ruled, ".claude", "rules", "zz.md"), "Commit small.\n");
    writeFileSync(join(ruled, ".claude", "rules", "style.md"), "Use spaces.\n");
    await send("Rules four");
    const [three, four] = ["Rules three", "Rules four"].map(first);
    assert.ok(sys(three).includes("## .claude/rules/new.md\nWrite tests first."), "read anew, the once");
    assert.equal(sys(four), sys(three), "kept from then on: neither a rule put there since nor an edit moves it");
    const said = lastTexts(four).filter((t) => t.startsWith("[Filament: .claude/rules/"));
    assert.deepEqual(said.map((t) => /^\[Filament: (\S+) (\w+)/.exec(t)?.slice(1)), [[".claude/rules/style.md", "changed"], [".claude/rules/zz.md", "appeared"]]);
  });
});

test("instructionsChanged: a file changed, gone or new is a note once its text; one the same, line endings aside, none", () => {
  const kept = { "/r/AGENTS.md": { file: "AGENTS.md", text: "a\n" }, "/r/CLAUDE.md": { file: "CLAUDE.md", text: null }, "/r/x.md": { file: "../x.md", text: "x" } };
  const now = { "/r/AGENTS.md": { file: "AGENTS.md", text: "a\r\n" }, "/r/CLAUDE.md": { file: "CLAUDE.md", text: "new" }, "/r/x.md": { file: "../x.md", text: null } };
  const got = instructionsChanged(kept, now, {});
  assert.deepEqual(got.map((c) => c.path), ["/r/CLAUDE.md", "/r/x.md"]);
  assert.match(got[0].text, /^\[Filament: CLAUDE\.md appeared since this chat's instructions were written; they keep no text of it until the chat's next compaction, and this is what holds now\.\n\nnew\n\]$/);
  assert.match(got[1].text, /^\[Filament: \.\.\/x\.md changed since .* It is gone: what it said no longer holds\.\]$/);
  const told = Object.fromEntries(got.map((c) => [c.path, c.hash]));
  assert.deepEqual(instructionsChanged(kept, now, told), [], "said once a text");
  // (fails before: yes — the review of 11-07: a file told of and then put back as the prompt has it was said no more,
  // and the agent's last word of it was the change)
  const putBack = { ...now, "/r/CLAUDE.md": { file: "CLAUDE.md", text: null }, "/r/x.md": { file: "../x.md", text: "x" } };
  const back = instructionsChanged(kept, putBack, told);
  assert.deepEqual(back.map((c) => c.text), [
    "[Filament: CLAUDE.md is gone again, as it was when this chat's instructions were written: what was said of it since no longer holds.]",
    "[Filament: ../x.md reads again as this chat's instructions have it: what was said of it since no longer holds.]",
  ]);
  assert.deepEqual(instructionsChanged(kept, putBack, { ...told, ...Object.fromEntries(back.map((c) => [c.path, c.hash])) }), [], "and that once");
});

// (fails before: yes — a file gone and an empty one hashed alike, so one told gone and put back empty, or told as it
// appeared empty and gone again, was said no more: the agent's last word of it was the change)
test("instructionsChanged: an empty file and none are told apart — one told gone and put back empty, or appeared empty and gone again, is said so", () => {
  const kept = { "/r/E.md": { file: "E.md", text: "" }, "/r/N.md": { file: "N.md", text: null } };
  const now = { "/r/E.md": { file: "E.md", text: null }, "/r/N.md": { file: "N.md", text: "" } };
  const got = instructionsChanged(kept, now, {});
  assert.deepEqual(got.map((c) => c.path), ["/r/E.md", "/r/N.md"]);
  const told = Object.fromEntries(got.map((c) => [c.path, c.hash]));
  assert.deepEqual(instructionsChanged(kept, now, told), [], "said once a text");
  const back = instructionsChanged(kept, kept, told);
  assert.deepEqual(back.map((c) => c.text), [
    "[Filament: E.md reads again as this chat's instructions have it: what was said of it since no longer holds.]",
    "[Filament: N.md is gone again, as it was when this chat's instructions were written: what was said of it since no longer holds.]",
  ]);
});

// (fails before: yes — paths compared by their spelling: on Windows a file listed or renamed in another case was said
// gone, a rule in a rules folder spelled so too, and what was told of it was told again)
test("instructionsChanged: on Windows a path in another case names the same file, a rules folder's rule among them", { skip: process.platform !== "win32" && "Windows names a file the same in any case" }, () => {
  /** @type {Record<string, { file: string, text: string | null, folder?: true }>} */
  const kept = {
    "C:\\r\\AGENTS.md": { file: "AGENTS.md", text: "a\n" },
    "C:\\r\\.claude\\rules": { file: ".claude/rules", text: "style.md", folder: true },
    "C:\\r\\.claude\\rules\\style.md": { file: ".claude/rules/style.md", text: "Use tabs.\n" },
  };
  /** @type {Record<string, { file: string, text: string | null, folder?: true }>} */
  const now = {
    "c:\\R\\agents.md": { file: "agents.md", text: "a\n" },
    "c:\\R\\.claude\\rules": { file: ".claude/rules", text: "Style.md", folder: true },
    "c:\\R\\.claude\\rules\\Style.md": { file: ".claude/rules/Style.md", text: "Use tabs.\n" },
  };
  assert.deepEqual(instructionsChanged(kept, now, {}), [], "the same files, the same texts");
  const edited = { ...now, "c:\\R\\agents.md": { file: "agents.md", text: "b\n" } };
  const got = instructionsChanged(kept, edited, {});
  assert.deepEqual(got.map((c) => c.path), ["C:\\r\\AGENTS.md"]);
  assert.match(got[0].text, /^\[Filament: AGENTS\.md changed since/);
  assert.deepEqual(instructionsChanged(kept, edited, { "c:\\r\\agents.md": got[0].hash }), [], "told once, whatever the spelling told");
});

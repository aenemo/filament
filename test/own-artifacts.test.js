// @ts-check
// An agent's own kind of lasting output that only its own app shows (TL-11, catalogues.js `ownArtifacts`, as Cursor's
// retired CLI's canvas was, which only Cursor's IDE opens): where Filament's artifact tool is given, its standing context
// names that tool in its place; and one it writes anyway is said on the chat's page, with where it lies.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURES, startApp, parseSse } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { agentOwnArtifacts, ownArtifactIn } from "../src/core/catalogues.js";
import { agentContext } from "../src/app/agent-context.js";
import { givenTools, standingFor } from "../src/adapters/agents/context.js";
import { NODE } from "./helpers/runtime.js";

const CANVAS = { tool: "canvas", shownIn: "Cursor's IDE", files: ".cursor/projects/*/canvases/*.canvas.tsx" };

describe("an agent's own kind of lasting output (TL-11)", () => {
  // (fails before: yes — the catalogue said nothing of Cursor's canvas) Cursor's CLI, the one agent that made them, is
  // retired: a connection still running it is an agent made by hand, which the catalogue names none for.
  test("an agent's own output is found by where its program writes it, on either slash; Cursor's retired CLI makes none Filament knows of", () => {
    for (const command of ["agent", "cursor-agent"]) assert.equal(agentOwnArtifacts({ type: "acp", acp: { command } }), null, command);
    assert.equal(agentOwnArtifacts({ type: "cursor-sdk" }), null, "Cursor's SDK route is not its CLI");
    assert.equal(agentOwnArtifacts({ type: "acp", acp: { command: "agy" } }), null);
    const win = "C:\\Users\\x\\.cursor\\projects\\C-Users-x-repo\\canvases\\report.canvas.tsx";
    assert.equal(ownArtifactIn(CANVAS, [null, "src/app.tsx", win]), win);
    assert.equal(ownArtifactIn(CANVAS, ["/home/x/.cursor/projects/repo/canvases/a.canvas.tsx"]), "/home/x/.cursor/projects/repo/canvases/a.canvas.tsx");
    for (const p of ["/home/x/.cursor/projects/repo/canvases/a.tsx", "/home/x/.cursor/projects/canvases/a.canvas.tsx", "/home/x/cursor/projects/r/canvases/a.canvas.tsx", "/r/canvases/a.canvas.tsx"]) assert.equal(ownArtifactIn(CANVAS, [p]), null, p);
  });

  // (fails before: yes — no rule named Filament's artifact in the canvas's place)
  test("its rule names Filament's artifact in its place, standing only where the session lists that tool", () => {
    const standing = (/** @type {any} */ o) => agentContext({ format: "anthropic", body: { model: "m", messages: [{ role: "user", content: "hi" }] }, graph: false, ...o });
    const ctx = standing({ work: "main", ownArtifacts: CANVAS });
    const rule = ctx.standing.find((b) => b.id === "own-artifacts");
    assert.ok(rule);
    assert.equal(rule.tool, "artifact");
    assert.match(rule.text, /use Filament's artifact, never your own canvas: .*a canvas opens only in Cursor's IDE/);
    const given = (/** @type {boolean} */ artifact) => standingFor(ctx, givenTools({ graph: false, launch: false, artifact })).some((b) => b.id === "own-artifacts");
    assert.equal(given(true), true, "the artifact tool given");
    assert.equal(given(false), false, "not given: no rule naming it");
    assert.ok(standing({ work: "part", ownArtifacts: CANVAS }).standing.some((b) => b.id === "own-artifacts"), "a sub-agent's too: its program makes them as well");
    assert.equal(standing({ work: null, ownArtifacts: CANVAS }).standing.some((b) => b.id === "own-artifacts"), false, "no rules for an outside client's request");
    assert.equal(standing({ work: "main" }).standing.some((b) => b.id === "own-artifacts"), false, "an agent with none");
  });
});

describe("an agent's own output through the app (TL-11)", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  const root = mkdtempSync(join(tmpdir(), "filament-own-artifacts-"));
  const projDir = join(root, "project");
  const seenLog = join(root, "seen.jsonl");
  before(async () => {
    mkdirSync(projDir);
    writeFileSync(join(projDir, "README.md"), "hello agent\n");
    const env = { FAKE_ACP_SEEN: seenLog };
    shim = await startApp({
      memory: true,
      configure: (cfg) => {
        cfg.upstreams = [{ id: "plain", name: "plain", type: "acp", acp: { command: NODE, args: [join(FIXTURES, "fake-acp-agent.mjs")], env, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
        cfg.routes = [{ match: "plain/*", upstream: "plain", upstreamModel: "{1}", enabled: true }];
        cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await removeDirs(root);
  });

  /** @param {string} model */
  const session = async (model) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model, preset: "plain" } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** @param {string} id @param {string} content */
  const turn = async (id, content) => {
    const res = await shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
    assert.equal(res.status, 200);
    return { res, runId: String(res.headers.get("x-filament-request-id")) };
  };
  /** @param {Response} res */
  const drained = async (res) => {
    for (const _ of parseSse(await res.text()));
  };
  /** What the fakes saw, a JSON line each. @returns {any[]} */
  const seen = () => (existsSync(seenLog) ? readFileSync(seenLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

  // (fails before: no — an agent the catalogue names no such output for was never told of one; held here)
  test("an agent that makes none is told no such rule", async () => {
    const before = seen().length;
    const p = await turn(await session("plain/fake-a"), "hello");
    await drained(p.res);
    await until(() => seen().slice(before).some((x) => x.what === "prompt"), "its prompt");
    assert.doesNotMatch(String(seen().slice(before).find((x) => x.what === "prompt")?.text || ""), /never your own canvas/);
  });
});

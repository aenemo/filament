// @ts-check
// How each chat's agent was last given its MCP servers (app/mcp-reach.js, s6 g-ui): what its turns say is kept for the
// chat's panel, and a server met down anew is said once on the chat's page.
// (fails before: yes — no turn kept how its agent was given a chat's servers, and one it could not reach was said on the
// record alone)
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createMcpReach, noteBlocked, unreachedNotice } from "../src/app/mcp-reach.js";

describe("a chat's MCP reach", () => {
  // (fails before: #31 — a Test left the warning owed and its private identity could not be checked)
  test("startup warnings point to their owner and only a matching Test ends the outage", () => {
    const reach = createMcpReach();
    const down = { server: "a", problem: "Missing program", identity: "private-key" };
    reach.note("chat", "Codex", down);
    const notice = unreachedNotice(down, "Codex", { plugin: "a@market" });
    assert.deepEqual(notice.connector, { server: "a", plugin: "a@market" });
    assert.doesNotMatch(JSON.stringify(notice), /private-key/);
    reach.tested("chat", "a", "other");
    assert.ok(reach.owed("chat", "a", "Codex"));
    reach.tested("chat", "a", "private-key");
    assert.equal(reach.owed("chat", "a", "Codex"), null);
    assert.equal(reach.of("chat").get("a")?.problem, null);
    assert.equal(reach.note("chat", "Codex", down).down, true);
  });

  // (fails before: #31 — the repaired server's fingerprint differs from a preflight refusal)
  test("only a Test of the same plugin clears an outstanding launcher warning", () => {
    const reach = createMcpReach();
    const report = (/** @type {any} */ r) => reach.note("chat", "Codex", r);
    noteBlocked({ blocked: [{ server: "a", plugin: "work@m", problem: "Missing launcher" }] }, [], report);
    reach.tested("chat", "a", "other", "different@m");
    assert.ok(reach.owed("chat", "a", "Codex"));
    reach.tested("chat", "a", "repaired", "work@m");
    assert.equal(reach.owed("chat", "a", "Codex"), null);
  });

  test("a sign-in request is new once per outage and account, with only the server name on the page", () => {
    const reach = createMcpReach();
    const down = { server: "tracker", identity: "work-spec", problem: "connection failed" };
    const auth = { ...down, signIn: true, problem: "private diagnostic" };
    reach.note("chat", "Codex", down);
    reach.said("chat", "tracker", "Codex");
    assert.equal(reach.note("chat", "Codex", auth).down, true);
    const notice = reach.owed("chat", "tracker", "Codex");
    assert.ok(notice);
    assert.deepEqual(unreachedNotice(notice, "Codex"), { type: "agent-notice", severity: "warning", title: "tracker needs you to sign in" });
    const first = reach.matching("chat", "tracker", auth.identity)?.challenge;
    assert.ok(first);
    reach.said("chat", "tracker", "Codex");
    assert.equal(reach.note("chat", "Codex", auth).down, false);
    assert.equal(reach.matching("chat", "tracker", auth.identity)?.challenge, first);
    assert.equal(reach.note("chat", "Codex", { ...auth, identity: "home-spec" }).down, true);
    assert.equal(reach.matching("chat", "tracker", auth.identity), null);
    const next = reach.matching("chat", "tracker", "home-spec")?.challenge;
    assert.ok(next && next !== first);
    reach.note("chat", "Codex", { ...down, problem: null });
    assert.equal(reach.matching("chat", "tracker", auth.identity)?.challenge, undefined);
    reach.note("chat", "Codex", auth);
    assert.notEqual(reach.matching("chat", "tracker", auth.identity)?.challenge, first);
  });

  test("kept by chat and server; a server down is owed a line until one is shown, then not again while it stays down", () => {
    let t = 1000;
    const reach = createMcpReach({ now: () => t });
    assert.deepEqual(reach.note("c1", "Antigravity", { server: "gh", tools: 120, direct: 40, door: 80, left: 0, problem: null }), { down: false });
    assert.deepEqual(reach.of("c1").get("gh"), { agent: "Antigravity", tools: 120, direct: 40, door: 80, left: 0, problem: null, stale: false, at: 1000 });
    assert.equal(reach.of("c2").size, 0, "another chat's servers are its own");
    t = 2000;
    const down = { server: "gh", problem: "MCP server gh exited (code 3)", stale: true };
    assert.deepEqual(reach.note("c1", "Antigravity", down), { down: true });
    assert.deepEqual(reach.of("c1").get("gh"), { agent: "Antigravity", tools: 120, direct: 40, door: 80, left: 0, problem: "MCP server gh exited (code 3)", stale: true, at: 2000 }, "the counts it does not say kept");
    // (fails before: yes — the reviewer's of 11-30: a line was marked said as it was heard, so a turn refused before its
    // run stood never showed it, and the next one did not either)
    assert.deepEqual(reach.note("c1", "Antigravity", down), { down: true }, "heard again before any line was shown: still owed");
    assert.deepEqual(reach.owed("c1", "gh", "Antigravity"), down);
    reach.said("c1", "gh", "Antigravity");
    assert.equal(reach.owed("c1", "gh", "Antigravity"), null);
    assert.deepEqual(reach.note("c1", "Antigravity", down), { down: false }, "shown: not again while it stays down");
    // (fails before: yes — the reviewer's of 11-30: a server whose output changes at each try was said at each)
    assert.deepEqual(reach.note("c1", "Antigravity", { server: "gh", problem: "MCP server gh exited (code 3): pid 4242" }), { down: false }, "other words while it stays down");
    assert.equal(reach.of("c1").get("gh")?.problem, "MCP server gh exited (code 3): pid 4242", "the panel says the newest");
    assert.deepEqual(reach.note("c1", "Codex", { server: "gh", problem: "MCP server gh: connection refused" }), { down: true }, "another agent has not been told");
    assert.equal(reach.of("c1").get("gh")?.tools, null, "another agent's counts are not this one's");
    assert.deepEqual(reach.note("c1", "Antigravity", { server: "gh", problem: null }), { down: false });
    reach.said("c1", "gh", "Antigravity");
    assert.deepEqual(reach.note("c1", "Antigravity", down), { down: true }, "down again after it answered, a mark made while it answered aside");
  });

  test("a problem's secrets are not kept, nor said", () => {
    const reach = createMcpReach();
    const problem = "MCP server gh: HTTP 401 — Bearer abcdefghijklmnopqrstuvwxyz0123 refused";
    reach.note("c", "Claude Code", { server: "gh", problem });
    assert.doesNotMatch(String(reach.of("c").get("gh")?.problem), /abcdefghijklmnop/);
    const n = unreachedNotice({ server: "gh", problem }, "Claude Code");
    assert.deepEqual([n.type, n.severity, n.title], ["agent-notice", "warning", "MCP server gh could not be reached: Claude Code has none of its tools"]);
    assert.doesNotMatch(String(n.description), /abcdefghijklmnop/);
    assert.equal(unreachedNotice({ server: "gh", problem: "down", stale: true }, "Codex").title, "MCP server gh did not answer: Codex was given the tools it last listed, and each call of them says it is down");
  });
});

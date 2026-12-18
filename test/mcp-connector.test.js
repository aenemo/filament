// @ts-check
// A chat's signed-in connector, reached by its coding agent at Filament's MCP door (http/mcp-connector.js; the owner's
// of 11-07, s6 g-gateway): the agent is given Filament's address for it, and the door's client adds the sign-in's token
// to each request, renewing it there on a 401. The agent holds no token, and a renewal changes nothing it was given, so
// its session goes on (chat-servers.js `chatKeyOf`). What goes to the server is its configured headers and the token,
// to that server alone: never on through a redirect to another address.
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnectorDoor } from "../src/http/mcp-connector.js";
import { createMcpSignIns } from "../src/app/sessions/mcp-sign-in.js";
import { createSignInStore } from "../src/services/mcp-sign-ins.js";
import { connectMcp, createMcpPool } from "../src/adapters/tools/mcp-client.js";
import { chatKeyOf } from "../src/adapters/agents/chat-servers.js";
import { readBody } from "../src/http/guards.js";
import { startOAuthMcp, pressAllow } from "./helpers/oauth-mcp-fake.js";
import { startApp } from "./helpers/app.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

const root = mkdtempSync(join(tmpdir(), "filament-connector-"));
/** @type {{ close: () => Promise<unknown> }[]} */
const open = [];
after(async () => {
  await Promise.all(open.map((x) => x.close()));
  removeTreeSync(root);
});
let dirs = 0;
/** Every token the fake hands out, as they look. */
const TOKEN_RE = /\b(?:at|rt)-\d+-\d+\b/;
/** A sign-in service over its own store, and one of the fake's servers signed in to as `name`. @param {string} name */
const signedIn = async (name) => {
  const f = await startOAuthMcp();
  open.push(f);
  const s = createMcpSignIns({ store: createSignInStore({ dataDir: join(root, `d${++dirs}`) }), selfBase: () => "http://127.0.0.1:4321" });
  const st = await s.start({ name, url: f.url });
  assert.equal((await s.back((await pressAllow(st.url)).searchParams)).ok, true);
  return { f, s };
};
/**
 * The door on a port of its own, as the front door routes `/mcp/c/` to it, closed with the file.
 * @param {ReturnType<typeof createConnectorDoor>} door
 */
const doorAt = async (door) => {
  const server = createServer(async (req, res) => {
    const p = new URL(String(req.url), "http://x").pathname;
    await door.handle(req, res, p.slice("/mcp/c/".length), req.method === "POST" ? await readBody(req, 1 << 20) : "");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  open.push({ close: () => door.close().then(() => new Promise((r) => (server.closeAllConnections(), server.close(() => r(null))))) });
  return `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
};
/** The agent, as any agent's client speaks to the door. @param {{ name: string, url: string }} given */
const agentAt = async (given) => {
  const conn = await connectMcp({ name: given.name, url: given.url, type: "http" }, { timeoutMs: 10_000 });
  open.push({ close: () => conn.close() });
  return conn;
};
/** @param {string} url @param {RequestInit} [init] */
const post = (url, init = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent", version: "1" } } }),
    ...init,
  });

/**
 * A remote server as a fetch of its own, for the door's client: it answers MCP's opening and its list in JSON, keeps
 * each request as it was sent (`seen`), and answers what `route` says first.
 * @param {{ url: string, init: any }[]} seen @param {(url: string, init: any) => Response | null} [route]
 * @returns {typeof fetch}
 */
const serverFetch = (seen, route = () => null) =>
  /** @type {any} */ (
    async (/** @type {string} */ url, /** @type {any} */ init) => {
      seen.push({ url, init });
      const routed = route(url, init);
      if (routed) return routed;
      if (init.method !== "POST") return new Response(null, { status: 405 });
      const m = JSON.parse(init.body);
      if (m.id === undefined) return new Response(null, { status: 202 });
      const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } : m.method === "tools/list" ? { tools: [] } : {};
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "s9", "set-cookie": "a=b" } });
    }
  );
/** A door whose client speaks to servers through `fetchImpl`. @param {typeof fetch} fetchImpl @param {import("../src/adapters/tools/mcp-client.js").McpAuth} auth */
const doorOver = (fetchImpl, auth) => createConnectorDoor({ pool: createMcpPool({ auth, connect: (spec, o) => connectMcp(spec, { ...o, fetchImpl }) }) });

describe("a coding agent's signed-in connector at Filament's door", () => {
  test("the door cannot recreate a warning when the person signs in and immediately out", async () => {
    const { f, s } = await signedIn("linear");
    const door = createConnectorDoor({ auth: s.auth });
    const base = await doorAt(door);
    const spec = { name: "linear", url: f.url };
    /** @type {any[]} */
    const heard = [];
    const watch = { reach: (/** @type {any} */ r) => void heard.push(r) };
    const first = await door.set(base, "chat", [spec], watch);
    const agent = await agentAt(first[0]);
    f.revokeAll();
    await assert.rejects(agent.call("whoami", {}), /signed out/);
    assert.equal(heard.at(-1).signIn, true);
    const st = await s.start(spec);
    assert.equal((await s.back((await pressAllow(st.url)).searchParams)).ok, true);
    s.signOut(f.url);
    heard.length = 0;
    const after = await door.set(base, "chat", [spec], watch);
    assert.equal(chatKeyOf(after), chatKeyOf(first));
    assert.equal(heard.length, 0, "no new warning until the next connection");
    await assert.rejects(agent.call("whoami", {}), /sign in/);
    assert.equal(heard.at(-1).signIn, true);
  });

  test("the door retires an old warning after signing back in, with the same agent session", async () => {
    const { f, s } = await signedIn("linear");
    const door = createConnectorDoor({ auth: s.auth });
    const base = await doorAt(door);
    /** @type {any[]} */
    const heard = [];
    const watch = { reach: (/** @type {any} */ r) => void heard.push(r) };
    const spec = { name: "linear", url: f.url };
    const first = await door.set(base, "chat", [spec], watch);
    const agent = await agentAt(first[0]);
    f.revokeAll();
    await assert.rejects(agent.call("whoami", {}), /signed out/);
    assert.equal(heard.at(-1).signIn, true);
    const st = await s.start(spec);
    assert.equal((await s.back((await pressAllow(st.url)).searchParams)).ok, true);
    heard.length = 0;
    const after = await door.set(base, "chat", s.forAgent([spec]).list, watch);
    assert.equal(chatKeyOf(after), chatKeyOf(first));
    assert.ok(!heard.some((r) => r.signIn), "the previous turn's outage has ended");
    assert.equal(f.seen.calls.length, 0);
    assert.equal(await agent.call("whoami", {}), "signed in as test-user (grant 2)");
    assert.equal(heard.at(-1)?.problem, null);
  });

  test("a live rejection belongs to the selected connector alone, including when it is replaced", async () => {
    const { f, s } = await signedIn("linear");
    const door = createConnectorDoor({ auth: s.auth });
    const base = await doorAt(door);
    /** @type {any[]} */
    const reports = [];
    const watch = { reach: (/** @type {any} */ r) => void reports.push(r) };
    const spec = { name: "linear", url: f.url };
    const [given] = await door.set(base, "chat", [spec], watch);
    const agent = await agentAt(given);
    assert.equal(await agent.call("whoami", {}), "signed in as test-user (grant 1)");
    f.revokeAll();
    await assert.rejects(agent.call("whoami", {}), /signed out/);
    const down = reports.at(-1);
    assert.equal(down.signIn, true);
    assert.ok(down.identity);
    assert.doesNotMatch(JSON.stringify(reports), TOKEN_RE);
    reports.length = 0;
    const [other] = await door.set(base, "chat", [{ ...spec, account: "personal" }], watch);
    assert.ok(!reports.some((r) => r.identity === down.identity));
    await assert.rejects(agentAt(other), /sign in/);
    assert.equal(reports.at(-1).signIn, true);
    assert.notEqual(reports.at(-1).identity, down.identity);
  });

  // (fails before: yes — the agent was given the token as the server's header, so a renewal changed its servers' key and
  // its session opened again, its whole conversation written to the provider's cache again)
  test("what the agent is given holds no token and stays the same across a renewal: the door renews on a 401 and asks again", async () => {
    const { f, s } = await signedIn("linear");
    const door = createConnectorDoor({ auth: s.auth });
    const base = await doorAt(door);
    const asked = [{ name: "linear", url: f.url }];
    const first = await door.set(base, "chat-1", s.forAgent(asked).list, { cwd: root });
    assert.match(first[0].url, new RegExp(`^${base}/mcp/c/chat-1/linear/[\\w-]{32}$`));
    assert.ok(!TOKEN_RE.test(JSON.stringify(first)), "the agent holds no token");
    const agent = await agentAt(first[0]);
    assert.equal(await agent.call("whoami", {}), "signed in as test-user (grant 1)");
    const renewals = () => f.seen.token.filter((t) => t.grant_type === "refresh_token").length;
    assert.equal(renewals(), 0);
    f.expireAll();
    assert.equal(await agent.call("whoami", {}), "signed in as test-user (grant 1)", "the server's 401 is answered at the door");
    assert.equal(renewals(), 1);
    const later = await door.set(base, "chat-1", s.forAgent(asked).list, { cwd: root });
    assert.deepEqual(later, first, "the same servers after the renewal");
    assert.equal(chatKeyOf(later), chatKeyOf(first), "the same key: the agent's session goes on");
  });

  // (the review of 11-07: another chat's signature was a 403, which told a caller the chat held that server)
  test("an address is good for its chat's server alone; a sign-in gone and a method MCP never sends are refused in words", async () => {
    const { f, s } = await signedIn("linear");
    const door = createConnectorDoor({ auth: s.auth });
    const base = await doorAt(door);
    const [one] = await door.set(base, "chat-1", [{ name: "linear", url: f.url }], { cwd: root });
    const [two] = await door.set(base, "chat-2", [{ name: "linear", url: f.url }], { cwd: root });
    const sig = (/** @type {string} */ u) => u.split("/").at(-1);
    assert.notEqual(sig(one.url), sig(two.url), "each chat's own");
    assert.equal((await post(one.url)).status, 200);
    const stolen = await post(`${base}/mcp/c/chat-2/linear/${sig(one.url)}`);
    assert.deepEqual([stolen.status, (await stolen.json()).error], [404, "no MCP server at this address now: the chat's next turn gives its servers again"], "answered as no server at all");
    const none = await post(`${base}/mcp/c/chat-3/linear/${sig(one.url)}`);
    assert.equal(none.status, 404);
    assert.equal((await post(one.url, { method: "PUT" })).status, 405);
    const agent = await agentAt(one);
    const seen = f.seen.mcpAuth.length;
    assert.equal(s.signOut(f.url).signedOut, true);
    await assert.rejects(agent.call("whoami", {}), /needs you to sign in \(Library › Plugins & Connectors › Sign in\)/, "said to the agent in words, not as a 401 its client would sign in for");
    assert.ok(f.seen.mcpAuth.slice(seen).every((a) => !a), "nothing with a token sent the server once signed out");
  });

  // (the review of 11-07: a configured header named in another case went beside the agent's own, both sent)
  test("what goes to the server is MCP's own headers, its configured ones and Filament's token, one name one header; nothing of the agent's request", async () => {
    /** @type {{ url: string, init: any }[]} */
    const seen = [];
    const door = doorOver(serverFetch(seen), { header: async () => "Bearer from-filament", renew: async () => ({ ok: false }) });
    const base = await doorAt(door);
    const [given] = await door.set(base, "c", [{ name: "n", url: "https://srv.example/mcp", headers: { "X-Team": "t", Accept: "text/plain" } }], { cwd: root });
    assert.deepEqual(Object.keys(given).sort(), ["name", "url"], "the configured headers stay at the door");
    const r = await post(given.url, { headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer agent", cookie: "x=y" } });
    assert.deepEqual([r.status, r.headers.get("set-cookie")], [200, null], "the server's cookie stays at the door");
    const opening = seen.find((x) => x.init.method === "POST");
    assert.equal(opening?.url, "https://srv.example/mcp");
    assert.deepEqual(opening?.init.headers, { "x-team": "t", "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: "Bearer from-filament" });
  });

  // (fails before: yes for Filament's own client, which followed any redirect — the codebase review of 11-23 found it in the
  // door's fetch, the server's configured headers going on to whatever address it named)
  test("a 307 or 308 to the server's own origin is followed with its method, body and token; one elsewhere, one that changes the request, or past three, fails in words and sends nothing elsewhere", async () => {
    /** @type {{ url: string, init: any }[]} */
    const seen = [];
    /** @type {Record<string, () => Response>} */
    const answers = {
      "https://srv.example/mcp": () => new Response(null, { status: 307, headers: { location: "/mcp/" } }),
      "https://srv.example/away": () => new Response(null, { status: 308, headers: { location: "https://other.example/mcp" } }),
      "https://srv.example/moved": () => new Response(null, { status: 302, headers: { location: "/mcp/" } }),
      "https://srv.example/loop": () => new Response(null, { status: 307, headers: { location: "/loop" } }),
    };
    const door = doorOver(
      serverFetch(seen, (url, init) => (answers[url] ? answers[url]() : init.redirect !== "manual" ? new Response("followed", { status: 500 }) : null)),
      { header: async () => "Bearer from-filament", renew: async () => ({ ok: false }) },
    );
    const base = await doorAt(door);
    const [mcp] = await door.set(base, "c", [{ name: "n", url: "https://srv.example/mcp" }], { cwd: root });
    const agent = await agentAt(mcp);
    assert.equal(agent.serverInfo?.name, "fake");
    const opening = seen.filter((x) => x.init.method === "POST").slice(0, 2);
    assert.deepEqual(opening.map((x) => [x.url, x.init.headers.authorization, x.init.redirect]), [
      ["https://srv.example/mcp", "Bearer from-filament", "manual"],
      ["https://srv.example/mcp/", "Bearer from-filament", "manual"],
    ]);
    assert.equal(opening[1].init.body, opening[0].init.body, "its body with it");
    for (const [path, status, to] of /** @type {const} */ ([["/away", 308, "https://other.example/mcp"], ["/moved", 302, "/mcp/"], ["/loop", 307, "/loop"]])) {
      seen.length = 0;
      const [given] = await door.set(base, `c${path}`, [{ name: "n", url: `https://srv.example${path}` }], { cwd: root });
      await assert.rejects(agentAt(given), (e) => {
        assert.match(String(/** @type {any} */ (e).message), new RegExp(`n at srv\\.example answered with a redirect \\(HTTP ${status} to ${to.replace(/[./]/g, "\\$&")}\\): a call with its key goes to the address kept and never on elsewhere`));
        return true;
      });
      assert.ok(seen.length > 0 && seen.every((x) => x.url.startsWith("https://srv.example/")), `${path}: nothing went elsewhere`);
      if (path === "/loop") assert.equal(seen.length, 4, "past three redirects, no fourth");
    }
  });

  test("an address is this run's and its chat's turn's: another run gives another, and a server the chat no longer gives answers no more", async () => {
    const seen = /** @type {{ url: string, init: any }[]} */ ([]);
    const auth = { header: async () => "Bearer t", renew: async () => ({ ok: false }) };
    const spec = { name: "n", url: "https://s/mcp" };
    const [a] = await createConnectorDoor({ auth }).set("http://h", "c", [spec]);
    const [b] = await createConnectorDoor({ auth }).set("http://h", "c", [spec]);
    assert.notEqual(a.url, b.url, "each run its own key");
    const door = doorOver(serverFetch(seen), auth);
    const base = await doorAt(door);
    const [kept] = await door.set(base, "c", [spec], { cwd: root });
    const [other] = await door.set(base, "d", [spec], { cwd: root });
    assert.equal((await post(kept.url)).status, 200);
    door.drop("c");
    assert.equal((await post(kept.url)).status, 404, "let go with the chat");
    assert.equal((await post(other.url)).status, 200, "another chat's stays");
    assert.equal((await door.set(base, "c", [spec], { cwd: root }))[0].url, kept.url, "given again, the same address");
    const [moved] = await door.set(base, "c", [{ ...spec, url: "https://s/elsewhere", account: "work" }], { cwd: root });
    assert.equal(moved.url, kept.url, "an edit of its address or account changes nothing the agent holds");
  });

  // (the review of 11-07: a 401 renewed again even where another request had renewed it already)
  test("a token newer than the one a 401 answered goes before a renewal", async () => {
    /** @type {string[]} */
    const sent = [];
    let renewals = 0;
    let token = "Bearer t1";
    const seen = /** @type {{ url: string, init: any }[]} */ ([]);
    const door = doorOver(
      serverFetch(seen, (_url, init) => {
        sent.push(init.headers.authorization);
        if (init.headers.authorization !== "Bearer t1") return null;
        token = "Bearer t2";
        return new Response("{}", { status: 401, headers: { "www-authenticate": "Bearer" } });
      }),
      { header: async () => token, renew: async () => (renewals++, { ok: false }) },
    );
    const base = await doorAt(door);
    const [given] = await door.set(base, "c", [{ name: "n", url: "https://s/mcp" }], { cwd: root });
    await agentAt(given);
    assert.deepEqual([sent.slice(0, 2), renewals], [["Bearer t1", "Bearer t2"], 0], "renewed meanwhile: the newer token, no renewal");
  });

  // (fails before: yes — a renewal that failed just now ended the connection as a sign-in gone: the next call connected
  // anew, the server's session lost; review of 11-28)
  test("a renewal that failed just now fails that call in words; the next renews and goes on, on the same connection", async () => {
    let token = "Bearer t1";
    let renewals = 0;
    const seen = /** @type {{ url: string, init: any }[]} */ ([]);
    const door = doorOver(
      serverFetch(seen, (_url, init) => (init.method === "POST" && JSON.parse(init.body).method === "tools/call" && init.headers.authorization === "Bearer t1" ? new Response("{}", { status: 401, headers: { "www-authenticate": "Bearer" } }) : null)),
      {
        header: async () => token,
        renew: async () => {
          if (++renewals === 1) return { ok: false, words: "its sign-in on s could not be renewed: the sign-in page did not answer" };
          token = "Bearer t2";
          return { ok: true };
        },
      },
    );
    const base = await doorAt(door);
    const [given] = await door.set(base, "c", [{ name: "n", url: "https://s/mcp" }], { cwd: root });
    const agent = await agentAt(given);
    await assert.rejects(agent.call("x", {}), /could not be renewed: the sign-in page did not answer/);
    await agent.call("x", {});
    const opened = seen.filter((x) => x.init.method === "POST" && JSON.parse(x.init.body).method === "initialize");
    assert.deepEqual([opened.length, renewals], [1, 2], "one connection throughout");
  });

  // (fails before: yes — a server that asked to be signed in to again was held back up to five minutes after the person
  // signed in again; review of 11-28)
  test("a server held back for its sign-in is asked at once once another token is held for it, and not before", async () => {
    let token = "Bearer old";
    const seen = /** @type {{ url: string, init: any }[]} */ ([]);
    const fetchImpl = serverFetch(seen, (_url, init) => (init.headers.authorization === "Bearer old" ? new Response("{}", { status: 401, headers: { "www-authenticate": "Bearer" } }) : null));
    const auth = { header: async () => token, renew: async () => ({ ok: false, ended: true, words: "signed out by s: sign in again in Library › Plugins & Connectors" }) };
    const door = createConnectorDoor({ pool: createMcpPool({ auth, failedWaitMs: 60_000, keepListed: true, connect: (spec, o) => connectMcp(spec, { ...o, fetchImpl }) }) });
    const base = await doorAt(door);
    const [given] = await door.set(base, "c", [{ name: "n", url: "https://s/mcp" }], { cwd: root });
    const opening = async () => (await post(given.url)).json();
    assert.match((await opening()).error?.message, /signed out by s/);
    assert.match((await opening()).error?.message, /asked again in \d+ s/, "held back while the token is the one refused");
    token = "Bearer new";
    assert.equal((await opening()).result?.serverInfo?.name, "fake", "signed in again: asked at once");
  });

  // (fails before: yes — /mcp/c/ was read as an agent's door token, and answered as one that names no session)
  test("Filament's front door sends /mcp/c/ to the connector door", async () => {
    const app = await startApp();
    try {
      const r = await post(`${app.url}/mcp/c/chat-1/linear/${"x".repeat(32)}`);
      assert.deepEqual([r.status, (await r.json()).error], [404, "no MCP server at this address now: the chat's next turn gives its servers again"]);
    } finally {
      await app.stop();
    }
  });
});

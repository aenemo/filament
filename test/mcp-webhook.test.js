// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:https";
import { setImmediate as next } from "node:timers/promises";
import { webhookPost } from "../src/adapters/tools/mcp-webhook.js";
import { testAuthority } from "./helpers/test-ca.js";

const url = "https://receiver.example.org/events";
const ready = () => ({ headers: {
  "content-type": "application/json", "x-mcp-subscription-id": "sub_fixture",
  "webhook-timestamp": "1800000000", "webhook-id": "msg_gap_fixture", "webhook-signature": "v1,fixture",
}, body: '{"type":"gap","cursor":"start"}' });

test("a callback requires a public HTTPS destination on every delivery", async () => {
  let connections = 0;
  let signs = 0;
  let addresses = ["127.0.0.1"];
  const post = webhookPost({
    resolve: async () => addresses,
    request: () => { connections++; throw new Error("unexpected connection"); },
  });
  const attempt = (address = url) => post(address, new AbortController().signal, () => { signs++; return ready(); });
  for (const blocked of ["http://receiver.example.org", "https://localhost", "https://127.0.0.1", "https://[::1]",
    "https://[::ffff:127.0.0.1]", "https://10.0.0.1", "https://[2001:db8::1]", "https://192.0.2.1"]) {
    assert.equal(await attempt(blocked), "connection_refused");
  }
  for (const bad of ["::1", "192.168.12.1", "100.64.0.1", "169.254.0.1", "198.18.0.1", "2001:db8::1", "::ffff:10.0.0.1", "fc00::1"]) {
    addresses = ["1.1.1.1", bad];
    assert.equal(await attempt(), "connection_refused");
  }
  assert.equal(connections, 0);
  assert.equal(signs, 0);
});

test("the deadline and cancellation cover DNS too, without a connection or signature", async () => {
  const controller = new AbortController();
  let calls = 0;
  /** @type {((answers: string[]) => void)[]} */
  const waiting = [];
  const post = webhookPost({
    resolve: () => new Promise((resolve) => waiting.push(resolve)), timeoutMs: 40,
    request: () => { calls++; throw new Error("unexpected connection"); },
  });
  const send = () => post(url, controller.signal, () => { calls++; return ready(); });
  const hold = setTimeout(() => {}, 2000);
  try {
    assert.equal(await send(), "timeout");
    const pending = send();
    controller.abort();
    assert.equal(await pending, "connection_refused");
    assert.equal(waiting.length, 2);
    for (const resume of waiting) resume(["1.1.1.1"]);
    await next();
    assert.equal(calls, 0);
  } finally { clearTimeout(hold); }
});

/** @param {import("node:test").TestContext} t */
async function receiver(t, servername = "receiver.example.org") {
  const host = "receiver.example.org";
  const authority = testAuthority();
  const { cert, key } = authority.issue({ name: "Receiver", dns: [host], now: Date.now() });
  /** @type {any[]} */
  const received = [];
  const server = createServer({ cert, key }, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    received.push([req.method, req.url, req.headers.host, req.headers.authorization, body,
      Object.fromEntries(Object.keys(ready().headers).map((key) => [key, req.headers[key]]))]);
    res.writeHead(307, { location: "/again" }).end("not a delivery status");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", () => done(null)));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  let lookups = 0;
  let connections = 0;
  const post = webhookPost({
    resolve: async () => [++lookups === 1 ? "1.1.1.1" : "127.0.0.1"],
    request: (to, options, reply) => {
      connections++;
      assert.equal(to.hostname, host);
      assert.equal(options.agent, false);
      assert.equal(options.rejectUnauthorized, true);
      const lookup = options.lookup;
      assert.ok(lookup);
      // Only this test's dialer can reach the fixture. Check the exact
      // address chosen by the adapter before substituting our loopback.
      return request(to, { ...options, ca: authority.ca, servername, port, family: 4, lookup: (name, opts, cb) => {
        lookup(name, { family: 4 }, (err, answer) => {
          assert.ifError(err);
          assert.equal(answer, "1.1.1.1");
          cb(null, "127.0.0.1", 4);
        });
      } }, reply);
    },
  });
  return { post, port, received, counts: () => ({ lookups, connections }) };
}

test("a verified TLS socket gets only the signed POST, with no redirect or reused address", async (t) => {
  const { post, port, received, counts } = await receiver(t);
  let signs = 0;
  const send = () => post(url, new AbortController().signal, () => { signs++; return ready(); });
  assert.equal(await send(), 307);
  assert.equal(await send(), "connection_refused");
  assert.deepEqual(counts(), { lookups: 2, connections: 1 });
  assert.equal(signs, 1);
  assert.deepEqual(received, [["POST", "/events", "receiver.example.org:" + port, undefined, ready().body, ready().headers]]);
});

test("a certificate for another host fails before signing", async (t) => {
  const { post, received } = await receiver(t, "another.example.org");
  let signs = 0;
  assert.equal(await post(url, new AbortController().signal, () => { signs++; return ready(); }), "tls_error");
  assert.equal(signs, 0);
  assert.deepEqual(received, []);
});

test("signing across the deadline sends no headers or body", async (t) => {
  const { post, received } = await receiver(t);
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const result = await post(url, new AbortController().signal, () => { clock += 5001; return ready(); });
  assert.equal(result, "timeout");
  assert.deepEqual(received, []);
});

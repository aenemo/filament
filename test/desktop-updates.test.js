// @ts-check
// The desktop app's updates (the owner's of 11-05; every system, asked in the app, the owner's of 11-07): the installed
// app finds a newer release on the public repository its releases go to, offers it, fetches the file for how it was
// installed once the person asks, takes it only where it matches the SHA-512 the release's latest*.yml gives, and asks
// again before it installs; a store's build opens its store. Nothing publishes from a build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { ASSETS, createUpdater, fetchInstaller, installArgs, isNewer, kindOf, lookForUpdate, releasesRepoOf, repoOf, shaIn, STORE_PAGES, updaterFetch } from "../desktop/lib/updates.js";
import { fetchTested } from "../src/services/updates.js";
import { webStandIn } from "./helpers/web-stand-in.js";
import { until } from "./helpers/wait.js";
import { trayRows } from "../desktop/lib/tray.js";
import { namesPublish } from "../scripts/dist-win.mjs";
import { removeTreeSync } from "../src/files/remove-tree.js";

const sha = (/** @type {string | Buffer} */ b) => createHash("sha512").update(b).digest("base64");
const EXE = Buffer.from("MZ the installer of 0.9.0");
const yml = (/** @type {string} */ name, /** @type {string} */ sum) =>
  `version: 0.9.0\nfiles:\n  - url: ${name}\n    sha512: ${sum}\n    size: ${EXE.length}\npath: ${name}\nsha512: ${sum}\nreleaseDate: '2026-11-05T00:00:00.000Z'\n`;

/**
 * GitHub, faked: the newest release's JSON, its assets' bytes; every URL asked, in order. `tested`: the agents'
 * programs the release was tested with (tested-agents.json), with GitHub's digest of them.
 * @param {{ tag?: string, assets?: string[], yml?: string, exe?: Buffer, status?: number, tested?: Buffer | null }} [o]
 */
const github = ({ tag = "v0.9.0", assets = ["Filament-0.9.0-setup-x64.exe", "latest.yml"], yml: y = yml("Filament-0.9.0-setup-x64.exe", sha(EXE)), exe = EXE, status = 200, tested = null } = {}) => {
  /** @type {string[]} */
  const asked = [];
  const set = tested ? [{ name: "tested-agents.json", size: tested.length, digest: `sha256:${createHash("sha256").update(tested).digest("hex")}`, browser_download_url: "https://dl/tested-agents.json" }] : [];
  /** @type {typeof fetch} */
  const fetchImpl = async (url) => {
    const u = String(url);
    asked.push(u);
    if (u.endsWith("/releases/latest"))
      return status !== 200
        ? new Response("{}", { status })
        : Response.json({ tag_name: tag, html_url: "https://github.com/o/r/releases/tag/v0.9.0", assets: [...assets.map((name) => ({ name, size: exe.length, browser_download_url: `https://dl/${name}` })), ...set] });
    if (u === "https://dl/latest.yml") return new Response(y);
    if (u === "https://dl/tested-agents.json") return tested ? new Response(new Uint8Array(tested)) : new Response("", { status: 404 });
    if (u.startsWith("https://dl/")) return new Response(new Uint8Array(exe));
    return new Response("", { status: 404 });
  };
  return { fetchImpl, asked };
};

test("the repository a package.json names, versions compared, and the SHA-512 latest.yml gives a file", () => {
  assert.deepEqual(repoOf({ repository: { type: "git", url: "git+https://github.com/invertibleMatrix/web-shop.git" } }), { owner: "invertibleMatrix", repo: "web-shop" });
  assert.deepEqual(repoOf({ repository: "https://github.com/a/b" }), { owner: "a", repo: "b" });
  assert.deepEqual(repoOf({ repository: "git@github.com:a/b.git" }), { owner: "a", repo: "b" });
  assert.equal(repoOf({ repository: "https://gitlab.com/a/b" }), null);
  assert.equal(repoOf(null), null);
  // (fails before: yes — the owner's of 11-07: the app looked in the code's own repository, which was private then, and a
  // private repository's releases answer 404 to anyone not signed in, so releases went to filament-releases; the code is
  // public since 0.9.83, and its own repository holds the releases again; filament-releases, which the apps built before
  // looked in, is archived with 0.9.91 as its last release)
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const builder = readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8");
  const publish = /^publish:\n((?: {2}.*\n)+)/m.exec(builder)?.[1] || "";
  const releases = releasesRepoOf(publish.replace(/^ {2}/gm, ""));
  assert.deepEqual(releases, { owner: "invertibleMatrix", repo: "filament" }, "the build names the releases' repository, so latest*.yml and app-update.yml are written");
  assert.deepEqual(releases, repoOf(pkg), "the code's own");
  // what electron-builder writes into the app (resources/app-update.yml), as the app reads it
  assert.deepEqual(releasesRepoOf("owner: invertibleMatrix\nrepo: filament-releases\nprovider: github\nupdaterCacheDirName: filament-updater\n"), { owner: "invertibleMatrix", repo: "filament-releases" });
  assert.equal(releasesRepoOf("provider: generic\nurl: https://x\n"), null);
  assert.equal(releasesRepoOf("provider: github\nowner: a/b\nrepo: c\n"), null, "no path in a name");
  assert.equal(releasesRepoOf(""), null);

  assert.equal(isNewer("0.9.0", "0.8.1"), true);
  assert.equal(isNewer("v0.8.10", "0.8.9"), true, "a v, and numbers, not letters");
  assert.equal(isNewer("0.8.1", "0.8.1"), false);
  assert.equal(isNewer("0.8.0", "0.8.1"), false);
  assert.equal(isNewer("1.0.0", "1.0.0-beta.2"), true, "a release comes after its prerelease");
  assert.equal(isNewer("1.0.0-beta.10", "1.0.0-beta.9"), true);
  assert.equal(isNewer("nightly", "0.8.1"), false);

  const y = yml("Filament-0.9.0-setup-x64.exe", "AbC+/=");
  assert.equal(shaIn(y, "Filament-0.9.0-setup-x64.exe"), "AbC+/=");
  assert.equal(shaIn(y, "other.exe"), null);
  assert.equal(shaIn("path: x.exe\nsha512: 'Zz=='\n", "x.exe"), "Zz==", "the older form, quoted");
  assert.deepEqual([installArgs(true), installArgs(false)], [["/S", "--updated", "--force-run"], ["/S", "--updated"]]);
});

test("a newer release is an update only with its installer and that installer's SHA-512; else none, saying why", async () => {
  const at = { owner: "o", repo: "r" };
  const found = await lookForUpdate({ current: "0.8.1", ...at, fetchImpl: github().fetchImpl });
  assert.deepEqual(found, { update: { version: "0.9.0", name: "Filament-0.9.0-setup-x64.exe", url: "https://dl/Filament-0.9.0-setup-x64.exe", size: EXE.length, sha512: sha(EXE), page: "https://github.com/o/r/releases/tag/v0.9.0", kind: "nsis", agents: null }, why: "" });
  const none = async (/** @type {any} */ g, current = "0.8.1") => (await lookForUpdate({ current, ...at, fetchImpl: g.fetchImpl })).why;
  assert.equal(await none(github(), "0.9.0"), "0.9.0 is as new as the newest release (0.9.0)");
  assert.equal(await none(github({ assets: ["Filament-0.9.0-setup-x64.exe"] })), "release 0.9.0 carries no latest.yml to check its Filament-0.9.0-setup-x64.exe by");
  assert.equal(await none(github({ assets: ["latest.yml"] })), "release 0.9.0 carries no Filament-0.9.0-setup-x64.exe");
  // (fails before: yes — the review of 85ff00e86: any *-setup-x64.exe was taken, and another version's under the tag
  // installed as a downgrade, again at every Quit)
  assert.equal(await none(github({ assets: ["Filament-0.8.0-setup-x64.exe", "latest.yml"], yml: yml("Filament-0.8.0-setup-x64.exe", sha(EXE)) })), "release 0.9.0 carries no Filament-0.9.0-setup-x64.exe");
  assert.equal(await none(github({ yml: yml("Another-setup-x64.exe", "x") })), "release 0.9.0's latest.yml gives no SHA-512 for Filament-0.9.0-setup-x64.exe");
  assert.equal(await none(github({ status: 404 })), "o/r has no release, or is not public");
  assert.equal(await none(github({ status: 403 })), "GitHub answered HTTP 403");
  assert.equal(await none(github({ tag: "nightly" })), 'the newest release\'s tag ("nightly") is no version');
});

test("the installer is kept only where it matches its SHA-512; one there already that matches is not fetched again; older ones go", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updates-"));
  try {
    const at = { owner: "o", repo: "r" };
    writeFileSync(join(dir, "Filament-0.8.5-setup-x64.exe"), "an older one");
    const g = github();
    const { update } = await lookForUpdate({ current: "0.8.1", ...at, fetchImpl: g.fetchImpl });
    assert.ok(update);
    const file = await fetchInstaller(update, dir, { fetchImpl: g.fetchImpl });
    assert.equal(file, join(dir, "Filament-0.9.0-setup-x64.exe"));
    assert.deepEqual(readFileSync(file), EXE);
    assert.deepEqual(readdirSync(dir), ["Filament-0.9.0-setup-x64.exe"], "no .part, no older installer");
    const n = g.asked.length;
    await fetchInstaller(update, dir, { fetchImpl: g.fetchImpl });
    assert.equal(g.asked.length, n, "a whole one there is not fetched again");

    rmSync(file);
    const bad = github({ exe: Buffer.from("MZ something else") });
    await assert.rejects(() => fetchInstaller(update, dir, { fetchImpl: bad.fetchImpl }), /the download of Filament 0\.9\.0 does not match the SHA-512 its release gives: it was not kept/);
    assert.deepEqual(readdirSync(dir), [], "nothing of it is left");
    // One there already that does not match is fetched again.
    writeFileSync(file, "tampered");
    await fetchInstaller(update, dir, { fetchImpl: g.fetchImpl });
    assert.deepEqual(readFileSync(file), EXE);
  } finally {
    removeTreeSync(dir);
  }
});

// (fails before: yes — a release's tested-agents.json was no part of an update, and nothing fetched it)
test("a release's tested agents: their file found beside the installer, fetched over https alone within its size, checked by GitHub's digest", async () => {
  const at = { owner: "o", repo: "r" };
  const set = Buffer.from(JSON.stringify({ agents: {} }));
  const g = github({ tested: set });
  const { update } = await lookForUpdate({ current: "0.8.1", ...at, fetchImpl: g.fetchImpl });
  assert.deepEqual(update?.agents, { url: "https://dl/tested-agents.json", size: set.length, digest: `sha256:${createHash("sha256").update(set).digest("hex")}` });
  const u = /** @type {any} */ (update);
  assert.deepEqual(await fetchTested(u, { fetchImpl: g.fetchImpl }), { agents: {} });
  /** The update, its file's address, size or digest as given. @param {Record<string, any>} agents */
  const as = (agents) => ({ ...u, agents: { ...u.agents, ...agents } });
  await assert.rejects(() => fetchTested(as({ digest: `sha256:${"0".repeat(64)}` }), { fetchImpl: g.fetchImpl }), /release 0\.9\.0's tested-agents\.json does not match the digest its release gives/);
  await assert.rejects(() => fetchTested(as({ size: 1024 * 1024 + 1 }), { fetchImpl: g.fetchImpl }), /release 0\.9\.0's tested-agents\.json is more than 1 MB: it was not read/);
  // One whose size said less, past it as it comes: refused, never cut.
  const big = github({ tested: Buffer.alloc(1024 * 1024 + 1, 32) });
  await assert.rejects(() => fetchTested(as({ size: 10, digest: "" }), { fetchImpl: big.fetchImpl }), /is more than 1 MB: it was not read/);
  await assert.rejects(() => fetchTested(as({ url: "http://dl/tested-agents.json" }), { fetchImpl: g.fetchImpl }), /tested-agents\.json isn't at an https address/);
  const words = github({ tested: Buffer.from("not JSON") });
  await assert.rejects(() => fetchTested(as({ digest: "" }), { fetchImpl: words.fetchImpl }), /tested-agents\.json isn't JSON/);
  // A release without it: none to fetch.
  const none = (await lookForUpdate({ current: "0.8.1", ...at, fetchImpl: github().fetchImpl })).update;
  assert.equal(none?.agents, null);
  await assert.rejects(() => fetchTested(/** @type {any} */ (none), { fetchImpl: g.fetchImpl }), /release 0\.9\.0 carries no tested-agents\.json/);
});

// (fails before: yes — nothing handed them on: the new Filament found none of them installed)
test("as the person's download begins, the release's tested agents go to the app's own Filament beside it; the download never waits on them, and a refusal is said", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updater-"));
  try {
    const g = github({ tested: Buffer.from(JSON.stringify({ agents: {} })) });
    /** @type {any[]} */
    const handed = [];
    /** @type {string[]} */
    const said = [];
    /** @type {(v: boolean) => void} */
    let readied = () => {};
    /** @type {Promise<boolean>} */
    const held = new Promise((r) => (readied = r));
    const up = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl: g.fetchImpl, log: (l) => said.push(l), readyAgents: async (version, set) => (handed.push([version, set]), held) });
    await up.look();
    assert.ok(!g.asked.includes("https://dl/tested-agents.json"), "a look fetches nothing of it: the person hasn't asked for the update");
    await up.fetch();
    assert.equal(up.state.phase, "ready", "the download is ready while the agents' programs are readied");
    await until(() => handed.length === 1, "handed on");
    assert.deepEqual(handed, [["0.9.0", { agents: {} }]]);
    readied(true);
    await until(() => said.includes("updates: the agents' programs Filament 0.9.0 was tested with, those newer than its agents run, install beside its download"), "said once readied");
    removeTreeSync(dir);
    const refusing = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl: g.fetchImpl, log: (l) => said.push(l), readyAgents: async () => { throw new Error("Filament here answered HTTP 403"); } });
    await refusing.look();
    await refusing.fetch();
    assert.equal(refusing.state.phase, "ready");
    await until(() => said.includes("updates: the agents' programs Filament 0.9.0 was tested with weren't readied (Filament here answered HTTP 403): it installs them itself once it runs"), "the refusal said");
  } finally {
    removeTreeSync(dir);
  }
});

const API = "https://api.github.com/repos/o/r/releases/latest";
/** The update 0.9.0 offers, its files at `https://dl.test/`. */
const UPDATE = { version: "0.9.0", name: "Filament-0.9.0-setup-x64.exe", url: "https://dl.test/Filament-0.9.0-setup-x64.exe", size: EXE.length, sha512: sha(EXE), page: "https://github.com/o/r/releases/tag/v0.9.0", kind: /** @type {const} */ ("nsis"), agents: null };
/** GitHub's answer for release 0.9.0, its files at `base`. @param {string} base */
const releaseAt = (base) => ({
  body: JSON.stringify({ tag_name: "v0.9.0", html_url: UPDATE.page, assets: [UPDATE.name, "latest.yml"].map((name) => ({ name, size: EXE.length, browser_download_url: `${base}/${name}` })) }),
});
/** A promise and its resolve, apart. */
const later = () => {
  /** @type {() => void} */
  let go = () => {};
  const p = new Promise((r) => (go = () => r(undefined)));
  return { p, go };
};

// (fails before: yes — the outside review's #10: the update file and the installer were fetched with fetch's own
// redirects, so one sent on through a plain address was taken, and the installer's own address was never checked)
test("the update file and the installer come over https alone: one at a plain address, or sent on through one, is refused in words, the plain address never asked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updates-https-"));
  try {
    const at = { owner: "o", repo: "r" };
    const y = yml(UPDATE.name, sha(EXE));
    const sent = webStandIn({ [API]: releaseAt("https://dl.test"), "https://dl.test/latest.yml": { to: "http://plain.test/latest.yml" }, "http://plain.test/latest.yml": { to: "https://cdn.test/latest.yml" }, "https://cdn.test/latest.yml": { body: y } });
    await assert.rejects(lookForUpdate({ current: "0.8.1", ...at, fetchImpl: sent.fetch }), { message: "release 0.9.0's latest.yml was sent on to an address that isn't https" });
    const web = webStandIn({ [API]: releaseAt("https://dl.test"), "https://dl.test/latest.yml": { body: y }, [UPDATE.url]: { to: "http://plain.test/x.exe" }, "http://plain.test/x.exe": { body: EXE } });
    const { update } = await lookForUpdate({ current: "0.8.1", ...at, fetchImpl: web.fetch });
    assert.deepEqual(update, UPDATE);
    await assert.rejects(fetchInstaller(UPDATE, dir, { fetchImpl: web.fetch }), { message: "the download was sent on to an address that isn't https" });
    await assert.rejects(fetchInstaller({ ...UPDATE, url: "http://plain.test/x.exe" }, dir, { fetchImpl: web.fetch }), { message: "the download isn't at an https address" });
    assert.deepEqual([[...sent.asked, ...web.asked].filter((u) => u.startsWith("http:")), readdirSync(dir)], [[], []], "no plain address asked, nothing kept");
    // Sent on over https, it comes.
    const moved = webStandIn({ [UPDATE.url]: { to: "https://cdn.test/x.exe" }, "https://cdn.test/x.exe": { body: EXE } });
    assert.deepEqual(readFileSync(await fetchInstaller(UPDATE, dir, { fetchImpl: moved.fetch })), EXE);
  } finally {
    removeTreeSync(dir);
  }
});

// (fails before: yes — the outside review's Medium: two downloads at once wrote one `.part`, so the file kept could be
// one the other wrote over after it was checked, and the first to end swept the other's part away)
test("two downloads of one installer at once each write a part of their own: the file kept is the one its SHA-512 checked, and the first to end leaves the other's part be", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updates-twice-"));
  try {
    const half = EXE.length >> 1;
    /**
     * Two downloads at once, each answered with its body's first half, then its second once let go (`go`): → each
     * one's end, once both have written their first half.
     * @param {Buffer[]} bodies
     */
    const atOnce = async (bodies) => {
      const go = bodies.map(later);
      const halfway = bodies.map(later);
      let n = 0;
      /** @type {typeof fetch} */
      const fetchImpl = async () => {
        const [b, g] = [bodies[n], go[n++]];
        return new Response(new ReadableStream({ async start(c) { c.enqueue(new Uint8Array(b.subarray(0, half))); await g.p; c.enqueue(new Uint8Array(b.subarray(half))); c.close(); } }));
      };
      const ends = bodies.map((_, i) =>
        fetchInstaller(UPDATE, dir, { fetchImpl, onProgress: (got) => void (got >= half && halfway[i].go()) }).then((file) => ({ file, error: "" }), (e) => ({ file: "", error: String(e?.message || e) })),
      );
      await Promise.all(halfway.map((h) => h.p));
      await new Promise((r) => setTimeout(r, 50));
      return { go: go.map((g) => g.go), ends };
    };
    const kept = join(dir, UPDATE.name);
    // A good one and a bad one: the good one ends first, then the bad one writes on.
    const one = await atOnce([EXE, Buffer.alloc(EXE.length, "x")]);
    one.go[0]();
    const first = await one.ends[0];
    one.go[1]();
    const second = await one.ends[1];
    assert.deepEqual([first, second.error], [{ file: kept, error: "" }, "the download of Filament 0.9.0 does not match the SHA-512 its release gives: it was not kept"]);
    assert.deepEqual([readFileSync(kept), readdirSync(dir)], [EXE, [UPDATE.name]], "the file kept is the one checked");
    // Two good ones: the first to end clears the folder but the other's part, and the other ends well too.
    rmSync(kept);
    const two = await atOnce([EXE, EXE]);
    two.go[0]();
    await two.ends[0];
    assert.equal(readdirSync(dir).length, 2, "the other's part is still there");
    two.go[1]();
    assert.deepEqual(await Promise.all(two.ends), [{ file: kept, error: "" }, { file: kept, error: "" }]);
    assert.deepEqual([readFileSync(kept), readdirSync(dir)], [EXE, [UPDATE.name]]);
  } finally {
    removeTreeSync(dir);
  }
});

/**
 * A stand-in for Electron's `net`: each request answered by `answer` once it is ended — a redirect it emits is cancelled
 * as an error where it was not aborted, as Electron's is —, each request and fetch kept.
 * @param {(req: any) => void} answer
 */
const netOf = (answer) => {
  /** @type {any[]} */
  const made = [];
  const net = {
    fetch: async (/** @type {string} */ url, /** @type {any} */ init) => (made.push({ fetch: url, redirect: init?.redirect }), new Response("followed")),
    request: (/** @type {any} */ o) => {
      /** @type {any} */
      const req = Object.assign(new EventEmitter(), { o, headers: {}, aborted: false });
      req.setHeader = (/** @type {string} */ k, /** @type {string} */ v) => void (req.headers[k] = v);
      req.abort = () => void (req.aborted = true);
      req.end = () => void setImmediate(() => answer(req));
      made.push(req);
      return req;
    },
  };
  return { net, made };
};
/** An answer as Electron's request gives it: a stream of `body`, its status and headers. @param {Buffer} body @param {number} [status] */
const answerOf = (body, status = 200) => Object.assign(Readable.from([body]), { statusCode: status, statusMessage: "OK", headers: { "content-length": String(body.length) } });

// (fails before: yes — the outside review's #10: the app's updater fetched with Electron's own fetch, which cancels a
// redirect it is asked to hand back, so no hop could be checked)
test("the app's fetch hands a redirect back as Node's does, its request ended; any other answer comes with its body; a fetch that follows is Electron's own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updates-net-"));
  try {
    const sent = netOf((req) => {
      req.emit("redirect", 302, "GET", "http://plain.test/x.exe", {});
      if (!req.aborted) req.emit("error", new Error("Redirect was cancelled"));
    });
    const res = await updaterFetch(sent.net)(UPDATE.url, { redirect: "manual", headers: { "user-agent": "Filament/0.9.0" } });
    assert.deepEqual([res.status, res.headers.get("location"), sent.made[0].aborted, sent.made[0].o, sent.made[0].headers], [302, "http://plain.test/x.exe", true, { url: UPDATE.url, method: "GET", redirect: "manual" }, { "user-agent": "Filament/0.9.0" }]);
    await assert.rejects(fetchInstaller(UPDATE, dir, { fetchImpl: updaterFetch(sent.net) }), { message: "the download was sent on to an address that isn't https" });
    assert.deepEqual(sent.made.map((r) => r.o.url), [UPDATE.url, UPDATE.url], "the plain address is never asked");
    // Sent on over https, then answered: the installer comes, checked.
    const moved = netOf((req) => (req.o.url === UPDATE.url ? req.emit("redirect", 302, "GET", "https://cdn.test/x.exe", {}) : req.emit("response", answerOf(EXE))));
    assert.deepEqual(readFileSync(await fetchInstaller(UPDATE, dir, { fetchImpl: updaterFetch(moved.net) })), EXE);
    assert.deepEqual(moved.made.map((r) => r.o.url), [UPDATE.url, "https://cdn.test/x.exe"]);
    // A request that follows its redirects is Electron's own fetch's; a stopped one asks nothing.
    assert.equal(await (await updaterFetch(sent.net)("https://dl.test/page")).text(), "followed");
    const stop = new AbortController();
    stop.abort();
    const none = netOf(() => {});
    await assert.rejects(updaterFetch(none.net)(UPDATE.url, { redirect: "manual", signal: stop.signal }), { name: "AbortError" });
    assert.deepEqual(none.made, []);
  } finally {
    removeTreeSync(dir);
  }
});

test("the updater: a look offers the update and fetches nothing; asked, it fetches once, its progress said, then ready; off, it asks nothing; a failure tries again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updater-"));
  try {
    const g = github();
    /** @type {any[]} */
    const moves = [];
    /** @type {string[]} */
    const said = [];
    let on = true;
    const up = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl: g.fetchImpl, log: (l) => said.push(l), onChange: (s) => moves.push({ ...s }), enabled: () => on });
    assert.equal(up.state.phase, "none");
    await Promise.all([up.look(), up.look()]);
    // (fails before: yes — the owner's of 11-07: a look fetched the installer unasked)
    assert.deepEqual(moves.map((m) => [m.phase, m.version]), [["available", "0.9.0"]], "two looks at once are one, and nothing is fetched");
    assert.equal(g.asked.filter((u) => u.endsWith(".exe")).length, 0);
    assert.equal(up.available?.version, "0.9.0");
    await up.look();
    assert.equal(moves.length, 1, "the same version is not offered twice");
    await Promise.all([up.fetch(), up.fetch()]);
    assert.equal(g.asked.filter((u) => u.endsWith(".exe")).length, 1, "two asks at once are one download");
    assert.deepEqual([moves[1].phase, moves.at(-1).phase], ["downloading", "ready"]);
    assert.ok(moves.some((m) => m.phase === "downloading" && m.received === EXE.length && m.size === EXE.length), "its progress");
    assert.equal(up.ready?.file, join(dir, "Filament-0.9.0-setup-x64.exe"));
    const n = moves.length;
    await up.fetch();
    assert.equal(moves.length, n, "ready: nothing fetched again");
    on = false;
    const asked = g.asked.length;
    await up.look();
    assert.equal(g.asked.length, asked, "updates off: GitHub is not asked");
    // a download that fails: failed, and why; asked again, it tries again
    removeTreeSync(dir);
    const bad = github({ exe: Buffer.from("MZ something else") });
    const once = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl: bad.fetchImpl });
    await once.look();
    await once.fetch();
    assert.deepEqual([once.state.phase, once.ready], ["failed", null]);
    assert.match(once.state.why, /does not match the SHA-512/);
    await once.fetch();
    assert.equal(bad.asked.filter((u) => u.endsWith(".exe")).length, 2);
    const broken = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl: async () => { throw new Error("offline"); }, log: (l) => said.push(l) });
    await broken.look();
    assert.equal(broken.available, null);
    assert.match(said.at(-1) || "", /^updates: the look failed \(offline\); the next one tries again$/);
    const unnamed = createUpdater({ current: "0.8.1", repo: null, dir, fetchImpl: () => assert.fail("asked") });
    await unnamed.look();
    // (fails before: yes — the same review: the installer of the update it came by stayed in the app's folder until the
    // next release) The build that runs is the newest: the folder empties.
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "Filament-0.9.0-setup-x64.exe.part"), "cut");
    const updated = createUpdater({ current: "0.9.0", repo: { owner: "o", repo: "r" }, dir, fetchImpl: github().fetchImpl });
    await updated.look();
    assert.deepEqual(readdirSync(dir), [], "the spent installer and a cut download go");
  } finally {
    removeTreeSync(dir);
  }
});

// (fails before: yes — the review of 11-07: Try again fetched the offer as it was first read, so a release whose files
// were uploaded again failed its SHA-512 at every try until the app restarted; and a release pulled while it was
// offered stayed offered)
test("Try again reads the release as it stands, and a release pulled while it is offered is offered no more", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updater-"));
  try {
    // the release's installer uploaded again under the same version: the first read's SHA-512 is the old file's
    let rebuilt = false;
    const NEW = Buffer.from("MZ the installer of 0.9.0, built again");
    const first = github({ yml: yml("Filament-0.9.0-setup-x64.exe", sha(EXE)), exe: NEW });
    const then = github({ yml: yml("Filament-0.9.0-setup-x64.exe", sha(NEW)), exe: NEW });
    /** @type {typeof fetch} */
    const fetchImpl = (url, init) => (rebuilt ? then : first).fetchImpl(url, init);
    const up = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl });
    await up.look();
    await up.fetch();
    assert.deepEqual([up.state.phase, up.ready], ["failed", null]);
    rebuilt = true;
    await up.fetch();
    assert.equal(up.state.phase, "ready", "the second try checks the file by the SHA-512 the release gives now");
    assert.equal(readFileSync(/** @type {any} */ (up.ready).file, "utf8"), String(NEW));
    // offered, not taken, then the release is pulled: the newest release is the build that runs
    removeTreeSync(dir);
    let pulled = false;
    /** @type {typeof fetch} */
    const pulling = (url, init) => (pulled ? github({ tag: "v0.8.1" }) : github()).fetchImpl(url, init);
    /** @type {string[]} */
    const phases = [];
    const offered = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir, fetchImpl: pulling, onChange: (s) => phases.push(s.phase) });
    await offered.look();
    pulled = true;
    await offered.look();
    assert.deepEqual([phases, offered.available, offered.state.version], [["available", "none"], null, ""]);
  } finally {
    removeTreeSync(dir);
  }
});

// (fails before: yes — the owner's of 11-08, Settings › About's Check now: a look said nothing of what it found, and none
// ran while the looking was off)
test("a look says what it found, and one the person asks for looks while the looking is off", async () => {
  const dir = mkdtempSync(join(tmpdir(), "filament-updater-"));
  const repo = { owner: "o", repo: "r" };
  try {
    const g = github();
    const up = createUpdater({ current: "0.8.1", repo, dir, fetchImpl: g.fetchImpl, enabled: () => false });
    assert.deepEqual(await up.look(), { result: "off" });
    assert.equal(g.asked.length, 0, "off: GitHub is not asked by itself");
    assert.deepEqual(await up.look(true), { result: "out", version: "0.9.0" });
    assert.equal(up.state.phase, "available", "offered as a look by itself offers it");
    assert.deepEqual(await up.look(true), { result: "out", version: "0.9.0" }, "asked again: still out");
    const newest = createUpdater({ current: "0.9.0", repo, dir, fetchImpl: github().fetchImpl });
    assert.deepEqual(await newest.look(true), { result: "newest", version: "0.9.0" });
    const bare = createUpdater({ current: "0.8.1", repo, dir, fetchImpl: github({ assets: ["latest.yml"] }).fetchImpl });
    assert.deepEqual(await bare.look(true), { result: "none", why: "release 0.9.0 carries no Filament-0.9.0-setup-x64.exe" });
    const none = createUpdater({ current: "0.8.1", repo, dir, fetchImpl: github({ status: 404 }).fetchImpl });
    assert.deepEqual(await none.look(true), { result: "none", why: "o/r has no release, or is not public" });
    // (fails before: yes — the review of 11-08: GitHub's refusal read as no update to take)
    const limited = createUpdater({ current: "0.8.1", repo, dir, fetchImpl: github({ status: 403 }).fetchImpl });
    assert.deepEqual(await limited.look(true), { result: "failed", why: "GitHub answered HTTP 403" });
    // (fails before: yes — the same review: a stalled look held every look after it, and Check now's "Checking…")
    /** @type {typeof fetch} */
    const stalls = (_url, init) => new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal?.reason)));
    const stalled = createUpdater({ current: "0.8.1", repo, dir, fetchImpl: stalls, lookMs: 20 });
    assert.deepEqual(await stalled.look(true), { result: "failed", why: "GitHub didn't answer within 0 seconds" });
    const offline = createUpdater({ current: "0.8.1", repo, dir, fetchImpl: async () => { throw new Error("offline"); } });
    assert.deepEqual(await offline.look(true), { result: "failed", why: "offline" });
    const unnamed = createUpdater({ current: "0.8.1", repo: null, dir, fetchImpl: () => assert.fail("asked") });
    assert.deepEqual(await unnamed.look(true), { result: "none", why: "this build names no repository to look in" });
  } finally {
    removeTreeSync(dir);
  }
});

// (fails before: yes — the owner's of 11-07: the updater knew Windows' installer alone, and a store's build would have
// fetched one)
test("each kind of install: its own file and update file, named as electron-builder.yml names them; a store's build offers its store, and fetches nothing", async () => {
  assert.deepEqual(
    [kindOf({ platform: "win32" }), kindOf({ platform: "darwin" }), kindOf({ platform: "linux", appImage: "/home/a/Filament.AppImage" }), kindOf({ platform: "linux", packageType: "deb\n", execPath: "/opt/Filament/filament-desktop" }), kindOf({ platform: "linux" })],
    ["nsis", "mac", "appimage", "deb", "page"],
  );
  // (fails before: yes — the review of 11-07: electron-builder writes the deb's package-type into the unpacked build's
  // resources too, so the app run from linux-unpacked offered to install a deb system-wide)
  assert.equal(kindOf({ platform: "linux", packageType: "deb", execPath: "/home/a/filament/dist/linux/0.9.0/linux-unpacked/filament-desktop" }), "page");
  assert.deepEqual([kindOf({ platform: "darwin", mas: true }), kindOf({ platform: "win32", windowsStore: true })], ["mac-store", "windows-store"]);
  const builder = readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8");
  // electron-builder spells x64 x86_64 in an AppImage's name and amd64 in a deb's (builder-util's getArtifactArchName)
  const artifact = (/** @type {string} */ section) => new RegExp(`^${section}:\\n(?: {2}.*\\n|\\s*\\n)*? {2}artifactName: (.+)$`, "m").exec(builder)?.[1] || "";
  const named = (/** @type {string} */ pattern, /** @type {string} */ arch, /** @type {string} */ ext) => pattern.replace("${version}", "1.2.3").replace("${arch}", arch).replace("${ext}", ext);
  assert.equal(ASSETS.nsis?.file("1.2.3"), named(artifact("nsis"), "x64", "exe"));
  assert.equal(ASSETS.mac?.file("1.2.3"), named(artifact("mac"), "arm64", "zip"));
  assert.equal(ASSETS.appimage?.file("1.2.3"), named(artifact("linux"), "x86_64", "AppImage"));
  assert.equal(ASSETS.deb?.file("1.2.3"), named(artifact("linux"), "amd64", "deb"));
  assert.deepEqual([ASSETS.nsis?.feed, ASSETS.mac?.feed, ASSETS.appimage?.feed, ASSETS.deb?.feed], ["latest.yml", "latest-mac.yml", "latest-linux.yml", "latest-linux.yml"]);
  // a Mac's update: the zip, by latest-mac.yml
  const zip = Buffer.from("PK the app");
  const mac = github({ assets: ["Filament-0.9.0-mac-arm64.dmg", "Filament-0.9.0-mac-arm64.zip", "latest-mac.yml"], exe: zip, yml: yml("Filament-0.9.0-mac-arm64.zip", sha(zip)) });
  /** @type {typeof fetch} */
  const macFetch = async (url, init) => (String(url) === "https://dl/latest-mac.yml" ? mac.fetchImpl("https://dl/latest.yml", init) : mac.fetchImpl(url, init));
  const got = await lookForUpdate({ current: "0.8.1", owner: "o", repo: "r", kind: "mac", fetchImpl: macFetch });
  assert.deepEqual([got.update?.name, got.update?.sha512, got.update?.kind], ["Filament-0.9.0-mac-arm64.zip", sha(zip), "mac"]);
  assert.equal((await lookForUpdate({ current: "0.8.1", owner: "o", repo: "r", kind: "deb", fetchImpl: github().fetchImpl })).why, "release 0.9.0 carries no Filament-0.9.0-linux-amd64.deb");
  // a store's build: the version and the page, nothing to fetch, its store's updates page
  for (const kind of /** @type {const} */ (["mac-store", "windows-store", "page"])) {
    const g = github();
    const { update } = await lookForUpdate({ current: "0.8.1", owner: "o", repo: "r", kind, fetchImpl: g.fetchImpl });
    assert.deepEqual(update, { version: "0.9.0", name: "", url: "", size: 0, sha512: "", page: "https://github.com/o/r/releases/tag/v0.9.0", kind });
    const up = createUpdater({ current: "0.8.1", repo: { owner: "o", repo: "r" }, dir: join(tmpdir(), "filament-never"), kind, fetchImpl: g.fetchImpl });
    await up.look();
    await up.fetch();
    assert.deepEqual([up.state.phase, up.ready], ["available", null], kind);
    assert.ok(!g.asked.some((u) => u.startsWith("https://dl/")), `${kind} fetches nothing`);
  }
  assert.deepEqual(STORE_PAGES, { "mac-store": "macappstore://showUpdatesPage", "windows-store": "ms-windows-store://downloadsandupdates" });
});

test("the tray: Check for updates where the installed app offers it, and the update's row as its notice has it — Update, its download, Restart to update; a build publishes nothing unless told", () => {
  const ids = (/** @type {any} */ f) => trayRows(f).map((r) => ("type" in r ? "-" : r.id)).join(" ");
  assert.equal(ids({ owned: true, state: "up", port: 1 }), "card harness browser dashboard - restart - logon notify - quit", "a checkout: neither");
  assert.equal(ids({ owned: true, state: "up", port: 1, updates: true }), "card harness browser dashboard - restart - logon notify updates - quit");
  const u = (/** @type {any} */ o) => ({ phase: "available", version: "0.9.0", kind: "nsis", page: "", received: 0, size: 100, why: "", ...o });
  const row = (/** @type {any} */ update) => /** @type {any} */ (trayRows({ owned: true, state: "up", port: 1, updates: true, update }).find((r) => "id" in r && r.id.startsWith("update-") || ("id" in r && r.id === "update")));
  assert.equal(ids({ owned: true, state: "up", port: 1, updates: true, update: u({ phase: "ready" }) }), "card harness browser dashboard - restart update - logon notify updates - quit");
  // (fails before: yes — the owner's of 11-07: the tray's row was Restart to update alone, the installer fetched unasked)
  assert.deepEqual([row(u({})).id, row(u({})).label], ["update-get", "Update to Filament 0.9.0"]);
  assert.deepEqual([row(u({ phase: "downloading", received: 42 })).label, row(u({ phase: "downloading", received: 42 })).enabled], ["Downloading Filament 0.9.0… 42%", false]);
  assert.equal(row(u({ phase: "failed" })).label, "Update to Filament 0.9.0 (try again)");
  assert.deepEqual([row(u({ phase: "ready" })).id, row(u({ phase: "ready" })).label], ["update", "Restart to update to Filament 0.9.0"]);
  assert.equal(row(u({ kind: "mac-store" })).label, "Update to Filament 0.9.0 in the App Store");
  assert.equal(row(u({ kind: "page" })).label, "See Filament 0.9.0's release");
  assert.equal(row(null), undefined);
  assert.equal(/** @type {any} */ (trayRows({ owned: true, state: "up", port: 1, updates: true }).find((r) => "id" in r && r.id === "updates")).label, "Check for updates");
  assert.equal(/** @type {any} */ (trayRows({ owned: true, state: "up", port: 1, updates: false }).find((r) => "id" in r && r.id === "updates")).checked, false);

  assert.equal(namesPublish([]), false);
  assert.equal(namesPublish(["--dir"]), false);
  assert.equal(namesPublish(["--publish", "always"]), true);
  assert.equal(namesPublish(["-p=onTag"]), true);
  assert.match(readFileSync(new URL("../scripts/dist.mjs", import.meta.url), "utf8"), /if \(!namesPublish\(args\)\) args = \[\.\.\.args, "--publish", "never"\];/, "electron-builder is told to publish nothing");
  assert.ok(existsSync(new URL("../desktop/lib/updates.js", import.meta.url)));
});

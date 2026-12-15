#!/usr/bin/env node
// @ts-check
// Filament's speed, measured as a person feels it (the performance pass of 11-29): the desktop app started on a
// throwaway data folder seeded through Filament's own API — a long chat whose turns read, run and write files and answer
// in markdown with code and tables, a 200-task graph on it, dozens of other chats in the left bar — and its page read
// over the DevTools protocol while it is used: the app's start, a chat opened from the left bar and switched back to,
// typing in the message box, the Plan's graph dragged and zoomed (idle, and while a turn runs), the page at rest, and
// turns added to the chat kept open. Each reading says time, the page's main-thread work (layouts, style, script, long
// tasks), its bytes read, its JS heap and DOM after a collection, and the page's and the server's processes as Windows
// counts them. The fake model and the stand-in memory engine are the desktop drive's (test/helpers/app.js); nothing
// here is a hook in the app. Every process it starts is ended, every folder it made is removed unless kept; the
// Filament you run is never touched. Windows only, as the desktop drive.
//   node scripts/perf-drive.mjs                         seed, measure, report
//   node scripts/perf-drive.mjs --turns 400 --chats 60  the long chat's turns, the left bar's other chats
//   node scripts/perf-drive.mjs --keep <dir>            seed into <dir> and keep it (its data and project folders)
//   node scripts/perf-drive.mjs --from <dir>            measure a folder --keep seeded (a copy of it: it stays as seeded)
//   node scripts/perf-drive.mjs --app <checkout>        the app of another checkout (a worktree at the commit before a fix)
//   node scripts/perf-drive.mjs --out <file.json>       the readings as JSON too
//   node scripts/perf-drive.mjs --only open,type        some measures alone: boot open switch elsewhere type graph idle busy working plan agents soak
//   node scripts/perf-drive.mjs --only switch,cycle     return to the long chat after one or two other chats, 20 times each
//   node scripts/perf-drive.mjs --only earlier          reveal its whole history, then leave and return to it
//   node scripts/perf-drive.mjs --only stream           leave and return while a long markdown answer streams
//   node scripts/perf-drive.mjs --profile               where each measure's script time went, by file and function
//   node scripts/perf-drive.mjs --only day --rounds 8   a day's use in rounds (not among the default measures): what
//                                                       the page keeps after each, and what grew from the first to the last
//   node scripts/perf-drive.mjs --only day --heap <dir> the first and last rounds' heap snapshots kept there too
import { copyTreeSync } from "../src/files/copy-tree.js";
import { removeTree } from "../src/files/remove-tree.js";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { defaultConfig } from "../src/config.js";
import { FAKE_SIDECAR, anthropicReply, fakeUpstream } from "../test/helpers/app.js";
import { sse, messageStart, messageEnd } from "../test/helpers/sse.js";
import { ownerHeaders } from "../src/services/owner.js";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEY = "perf-key";
const LIVE_PORT = 20300;
const MODEL = "claude-sonnet-5-5";
const ELECTRON = /** @type {string} */ (/** @type {unknown} */ (electronPath));
/** @param {string} name */
const opt = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? "" : process.argv[i + 1] || "";
};
const TURNS = Number(opt("--turns")) || 400;
const CHATS = Number(opt("--chats")) || 60;
const KEEP = opt("--keep") ? resolve(opt("--keep")) : "";
const FROM = opt("--from") ? resolve(opt("--from")) : "";
const APP = opt("--app") ? resolve(opt("--app")) : HERE;
const OUT = opt("--out") ? resolve(opt("--out")) : "";
const ONLY = new Set((opt("--only") || "boot,open,switch,elsewhere,type,graph,idle,busy,working,plan,agents,soak").split(",").map((s) => s.trim()).filter(Boolean));
const PROFILE = process.argv.includes("--profile");
const ROUNDS = Number(opt("--rounds")) || 8;
const HEAP = opt("--heap") ? resolve(opt("--heap")) : "";
if (process.platform !== "win32") {
  console.log("the perf drive reads Windows' process list; on this platform it does not run yet");
  process.exit(0);
}
if (!existsSync(join(APP, "desktop", "main.js"))) {
  console.log(`no app at ${APP}: --app names a checkout of Filament`);
  process.exit(1);
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** @template T @param {() => Promise<T | null | undefined | false> | T | null | undefined | false} fn @param {number} ms @param {string} what @returns {Promise<T>} */
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve()
      .then(fn)
      .catch(() => null);
    if (v) return /** @type {T} */ (v);
    if (Date.now() > end) throw new Error(`no ${what} after ${Math.round(ms / 1000)} s`);
    await sleep(200);
  }
}
/** A free port, never the Filament you run. @returns {Promise<number>} */
const freePort = () =>
  new Promise((done) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = /** @type {any} */ (s.address()).port;
      s.close(() => done(port === LIVE_PORT ? freePort() : port));
    });
  });

// ---- the machine's processes -------------------------------------------------------------------------------------------
/** @typedef {{ pid: number, parent: number, name: string, line: string, cpu: number, privateMB: number, workingMB: number }} Proc */
/** Every process, with its CPU seconds and memory. @returns {Proc[]} */
function processes() {
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,KernelModeTime,UserModeTime,PrivatePageCount,WorkingSetSize | ConvertTo-Json -Compress"], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out).map((/** @type {any} */ p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, name: String(p.Name || ""), line: String(p.CommandLine || ""), cpu: (Number(p.KernelModeTime || 0) + Number(p.UserModeTime || 0)) / 1e7, privateMB: Number(p.PrivatePageCount || 0) / 1048576, workingMB: Number(p.WorkingSetSize || 0) / 1048576 }));
}
/** Every process under `pid`, it included. @param {number} pid @param {Proc[]} [all] */
function treeOf(pid, all = processes()) {
  const out = all.filter((p) => p.pid === pid);
  for (let i = 0; i < out.length; i++) for (const c of all) if (c.parent === out[i].pid && !out.includes(c)) out.push(c);
  return out;
}
/** @param {number} pid */
function endTree(pid) {
  for (const p of treeOf(pid).reverse()) {
    try {
      process.kill(p.pid);
    } catch {}
  }
}
/**
 * The app's processes by their part: the page's renderer (the largest renderer: the harness's, its other pages are
 * small), the GPU's, the server's (the Node under the app that listens), Electron's own. @param {number} appPid @param {number} port
 */
function partsOf(appPid, port) {
  const tree = treeOf(appPid);
  const renderers = tree.filter((p) => /--type=renderer/.test(p.line)).sort((a, b) => b.privateMB - a.privateMB);
  const gpu = tree.find((p) => /--type=gpu-process/.test(p.line)) || null;
  const server = tree.find((p) => /--type=utility/.test(p.line) && /node\.mojom\.NodeService/.test(p.line)) || null;
  const main = tree.find((p) => p.pid === appPid) || null;
  void port;
  return { page: renderers[0] || null, gpu, server, main };
}
/** @param {Proc | null} p */
const memOf = (p) => (p ? { privateMB: Math.round(p.privateMB), workingMB: Math.round(p.workingMB), cpuS: Math.round(p.cpu * 10) / 10 } : null);

// ---- the DevTools protocol -----------------------------------------------------------------------------------------------
/** @param {number} debug @returns {Promise<{ id: string, url: string, type: string, webSocketDebuggerUrl: string }[]>} */
const targetsOf = (debug) =>
  fetch(`http://127.0.0.1:${debug}/json/list`, { signal: AbortSignal.timeout(3000) })
    .then((r) => r.json())
    .catch(() => []);
/** A page's DevTools, kept open: commands, and the events it sends. @param {string} url */
async function devtools(url) {
  const ws = new WebSocket(url);
  await new Promise((ok, no) => {
    ws.addEventListener("open", () => ok(undefined));
    ws.addEventListener("error", () => no(new Error("no DevTools connection")));
  });
  let seq = 0;
  /** @type {Map<number, { ok: (v: any) => void, no: (e: Error) => void, timer: NodeJS.Timeout }>} */
  const waiting = new Map();
  /** @type {Map<string, ((p: any) => void)[]>} */
  const heard = new Map();
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(String(m.data));
    if (d.id) {
      const w = waiting.get(d.id);
      if (!w) return;
      waiting.delete(d.id);
      clearTimeout(w.timer);
      if (d.error) w.no(new Error(`${d.error.message}${d.error.data ? `: ${d.error.data}` : ""}`));
      else w.ok(d.result);
    } else for (const fn of heard.get(d.method) || []) fn(d.params);
  });
  /** @param {string} method @param {object} [params] @returns {Promise<any>} */
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      const id = ++seq;
      const timer = setTimeout(() => (waiting.delete(id), no(new Error(`${method}: the page did not answer`))), 180000);
      waiting.set(id, { ok, no, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  /** @param {string} expression */
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  return {
    send,
    evaluate,
    /** Hear `method`'s events; the answer stops hearing them. @param {string} method @param {(p: any) => void} fn */
    on: (method, fn) => {
      heard.set(method, [...(heard.get(method) || []), fn]);
      return () => void heard.set(method, (heard.get(method) || []).filter((f) => f !== fn));
    },
    close: () => ws.close(),
  };
}
/** @typedef {Awaited<ReturnType<typeof devtools>>} Tools */

/** The page's own counters: what a measure took is the difference of two. @param {Tools} t @returns {Promise<Record<string, number>>} */
const metricsOf = async (t) => Object.fromEntries(((await t.send("Performance.getMetrics")).metrics || []).map((/** @type {any} */ m) => [m.name, m.value]));
/** What the page did between two counters, in ms and counts. @param {Record<string, number>} a @param {Record<string, number>} b */
const workOf = (a, b) => ({
  layouts: b.LayoutCount - a.LayoutCount,
  styles: b.RecalcStyleCount - a.RecalcStyleCount,
  layoutMs: Math.round((b.LayoutDuration - a.LayoutDuration) * 1000),
  styleMs: Math.round((b.RecalcStyleDuration - a.RecalcStyleDuration) * 1000),
  scriptMs: Math.round((b.ScriptDuration - a.ScriptDuration) * 1000),
  taskMs: Math.round((b.TaskDuration - a.TaskDuration) * 1000),
});
/** The JS heap and the DOM after a collection: what the page keeps. @param {Tools} t */
async function keptOf(t) {
  await t.send("HeapProfiler.collectGarbage");
  await t.send("HeapProfiler.collectGarbage");
  const heap = await t.send("Runtime.getHeapUsage");
  const dom = await t.send("Memory.getDOMCounters");
  return { heapMB: Math.round((heap.usedSize / 1048576) * 10) / 10, nodes: dom.nodes, listeners: dom.jsEventListeners, documents: dom.documents, ...(await t.evaluate(ELEMENTS)) };
}
/**
 * The elements in the document, and where most of them are: from the body down, the child holding the most, while it
 * holds at least half of its parent's (each step its tag, id, first classes and how many elements it holds).
 */
const ELEMENTS = `(() => {
  const all = document.querySelectorAll("*");
  const held = new Map();
  for (let i = all.length - 1; i > 0; i--) {
    const el = all[i], p = el.parentElement;
    held.set(p, (held.get(p) || 0) + 1 + (held.get(el) || 0));
  }
  const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + [...el.classList].slice(0, 2).map((c) => "." + c).join("");
  const heaviest = [];
  for (let at = document.body; at; ) {
    heaviest.push(name(at) + " " + (held.get(at) || 0));
    const top = [...at.children].sort((a, b) => (held.get(b) || 0) - (held.get(a) || 0))[0];
    at = top && (held.get(top) || 0) >= 0.5 * (held.get(at) || 0) ? top : null;
  }
  const transcript = held.get(document.querySelector(".transcript")) || 0;
  const shelf = held.get(document.querySelector(".transcript-shelf")) || 0;
  const turnsDrawn = document.querySelectorAll(".transcript section.turn").length;
  const turnsShelved = document.querySelectorAll(".transcript-shelf section.turn").length;
  return { elements: all.length, heaviest, transcript, shelf, other: all.length - transcript - shelf, turnsDrawn, turnsShelved };
})()`;
/** The page's heap snapshot as DevTools takes it (after a collection of its own), its text. @param {Tools} t */
async function snapshotOf(t) {
  /** @type {string[]} */
  const chunks = [];
  const off = t.on("HeapProfiler.addHeapSnapshotChunk", (p) => chunks.push(p.chunk));
  try {
    await t.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  } finally {
    off();
  }
  return chunks.join("");
}
/**
 * What a heap snapshot holds by kind: an object or a native by its constructor (a node the page let go of but something
 * still holds, "Detached"), a function by its name, anything else by its type; how many, and their own bytes.
 * @param {string} text @returns {Map<string, { count: number, bytes: number }>}
 */
function kindsOf(text) {
  const s = JSON.parse(text);
  const fields = /** @type {string[]} */ (s.snapshot.meta.node_fields);
  const types = /** @type {string[]} */ (s.snapshot.meta.node_types[0]);
  const [type, name, size, detached] = ["type", "name", "self_size", "detachedness"].map((f) => fields.indexOf(f));
  /** @type {Map<string, { count: number, bytes: number }>} */
  const by = new Map();
  for (let i = 0; i < s.nodes.length; i += fields.length) {
    const t = types[s.nodes[i + type]];
    const kind = t === "object" || t === "native" ? `${detached >= 0 && s.nodes[i + detached] === 2 ? "Detached " : ""}${s.strings[s.nodes[i + name]]}` : t === "closure" ? `${s.strings[s.nodes[i + name]] || "(anonymous)"}()` : `(${t})`;
    const e = by.get(kind) || { count: 0, bytes: 0 };
    e.count++;
    e.bytes += s.nodes[i + size];
    by.set(kind, e);
  }
  return by;
}
/** What grew from one snapshot's kinds to another's: the most bytes first, and the most objects. @param {Map<string, { count: number, bytes: number }>} a @param {Map<string, { count: number, bytes: number }>} b */
function grewOf(a, b, n = 25) {
  const rows = [...b].map(([kind, v]) => ({ kind, count: v.count - (a.get(kind)?.count || 0), kb: Math.round((v.bytes - (a.get(kind)?.bytes || 0)) / 1024) }));
  return { byBytes: [...rows].sort((x, y) => y.kb - x.kb).slice(0, n), byCount: [...rows].sort((x, y) => y.count - x.count).slice(0, n) };
}
/** Bytes the page read while `fn` ran, by address (ids as :id). @param {Tools} t */
function bytesWatch(t) {
  /** @type {Map<string, string>} */
  const urls = new Map();
  /** @type {Map<string, number>} */
  const by = new Map();
  /** @type {Map<string, number>} */
  const asked = new Map();
  let on = false;
  t.on("Network.responseReceived", (p) => {
    if (!on) return;
    const u = new URL(p.response.url).pathname.replace(/\/[0-9a-z]{8}(?=\/|$)/g, "/:id");
    urls.set(p.requestId, u);
    asked.set(u, (asked.get(u) || 0) + 1);
  });
  t.on("Network.loadingFinished", (p) => {
    if (!on) return;
    const u = urls.get(p.requestId) || "?";
    by.set(u, (by.get(u) || 0) + Number(p.encodedDataLength || 0));
  });
  return {
    start() {
      urls.clear();
      by.clear();
      asked.clear();
      on = true;
    },
    stop() {
      on = false;
      const all = [...by.entries()].sort((a, b) => b[1] - a[1]);
      const often = [...asked.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      return {
        kb: Math.round(all.reduce((s, [, n]) => s + n, 0) / 1024),
        requests: urls.size,
        biggest: all.slice(0, 5).map(([u, n]) => `${u} ${Math.round(n / 1024)} KB`),
        byAddress: Object.fromEntries(often),
      };
    },
  };
}
/**
 * What the events feed sent the page while a measure ran: its messages and their bytes, in all and by type, the most
 * first. Every window of Filament's parses each one, whoever reads it.
 * @param {Tools} t
 */
function feedWatch(t) {
  /** @type {Map<string, { n: number, bytes: number }>} */
  const by = new Map();
  let on = false;
  t.on("Network.eventSourceMessageReceived", (p) => {
    if (!on) return;
    const data = String(p.data || "");
    let type = "?";
    try {
      type = String(JSON.parse(data)?.type || "?");
    } catch {}
    const was = by.get(type) || { n: 0, bytes: 0 };
    by.set(type, { n: was.n + 1, bytes: was.bytes + data.length });
  });
  return {
    start() {
      by.clear();
      on = true;
    },
    stop() {
      on = false;
      const all = [...by.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
      return {
        messages: all.reduce((s, [, x]) => s + x.n, 0),
        kb: Math.round(all.reduce((s, [, x]) => s + x.bytes, 0) / 1024),
        byType: Object.fromEntries(all.map(([k, x]) => [k, `${x.n} · ${Math.round(x.bytes / 1024)} KB`])),
      };
    },
  };
}
/**
 * Where the page's script time went while a measure ran, sampled by V8's profiler: its own time by file and by function,
 * the most first, in ms. The profiler slows what it watches: its readings say where the time goes, the measures without
 * it how long things take.
 * @param {Tools} t
 */
function profileWatch(t) {
  return {
    async start() {
      await t.send("Profiler.enable");
      await t.send("Profiler.setSamplingInterval", { interval: 250 });
      await t.send("Profiler.start");
    },
    async stop() {
      const { profile } = await t.send("Profiler.stop");
      /** @type {Map<number, any>} */
      const nodes = new Map((profile.nodes || []).map((/** @type {any} */ n) => [n.id, n]));
      /** @type {Map<number, number>} */
      const self = new Map();
      (profile.samples || []).forEach((/** @type {number} */ id, /** @type {number} */ i) => self.set(id, (self.get(id) || 0) + Number(profile.timeDeltas?.[i] || 0)));
      /** @type {Map<string, number>} */
      const byFile = new Map();
      /** @type {Map<string, number>} */
      const byFunction = new Map();
      for (const [id, us] of self) {
        const f = nodes.get(id)?.callFrame;
        if (!f) continue;
        const file = f.url ? new URL(f.url, "http://x").pathname.replace(/^.*\/(src|ui|desktop)\//, "$1/") : `(${f.functionName || "program"})`;
        byFile.set(file, (byFile.get(file) || 0) + us);
        if (f.url) {
          const fn = `${file}:${f.lineNumber + 1} ${f.functionName || "(anonymous)"}`;
          byFunction.set(fn, (byFunction.get(fn) || 0) + us);
        }
      }
      // A function's whole time, what it called counted in: each sample counts once for every function on its stack.
      /** @type {Map<number, number>} */
      const parent = new Map();
      for (const n of profile.nodes || []) for (const c of n.children || []) parent.set(c, n.id);
      /** @type {Map<string, number>} */
      const whole = new Map();
      for (const [id, us] of self) {
        const on = new Set();
        for (let at = /** @type {number | undefined} */ (id); at !== undefined; at = parent.get(at)) {
          const f = nodes.get(at)?.callFrame;
          if (!f?.url) continue;
          const file = new URL(f.url, "http://x").pathname.replace(/^.*\/(src|ui|desktop)\//, "$1/");
          on.add(`${file}:${f.lineNumber + 1} ${f.functionName || "(anonymous)"}`);
        }
        for (const k of on) whole.set(k, (whole.get(k) || 0) + us);
      }
      const top = (/** @type {Map<string, number>} */ m, /** @type {number} */ n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => `${Math.round(us / 100) / 10} ms ${k}`);
      return { byFile: top(byFile, 14), byFunction: top(byFunction, 24), whole: top(whole, 30) };
    },
  };
}
/** Spread of a list of ms. @param {number[]} xs */
const spread = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (/** @type {number} */ q) => (s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))] * 10) / 10 : 0);
  return { n: s.length, p50: at(0.5), p95: at(0.95), max: s.length ? Math.round(s[s.length - 1] * 10) / 10 : 0 };
};

// The page's own instruments, put in once: long tasks, frame gaps, a settle (the document quiet after a change) and each
// keystroke's wait for its frame.
const INSTRUMENT = `(() => {
  if (window.__perf) return true;
  const P = { long: [], frames: null, keys: [] };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.long.push({ at: e.startTime, ms: e.duration }); }).observe({ type: "longtask" }); } catch {}
  P.longSince = (t) => { const l = P.long.filter((e) => e.at >= t); return { count: l.length, ms: Math.round(l.reduce((s, e) => s + e.ms, 0)), blockingMs: Math.round(l.reduce((s, e) => s + Math.max(0, e.ms - 50), 0)), worst: Math.round(Math.max(0, ...l.map((e) => e.ms))) }; };
  P.startFrames = () => { const f = (P.frames = { gaps: [], last: performance.now(), on: true }); const tick = (t) => { if (!f.on) return; f.gaps.push(t - f.last); f.last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); };
  P.stopFrames = () => { const f = P.frames; P.frames = null; if (!f) return []; f.on = false; return f.gaps; };
  P.settle = (id, t0, previous, quiet = 400, max = 60000, empty = false) => new Promise((done) => {
    let firstMs = null, frameMs = null;
    let last = performance.now();
    let changes = 0;
    const ready = () => {
      if (location.hash.split("/")[2] !== id) return false;
      const row = document.querySelector(".transcript section.turn");
      return (row && row !== previous) || (empty && document.querySelector(".transcript-inner.draft"));
    };
    const seen = () => {
      if (firstMs !== null || !ready()) return;
      firstMs = Math.round(performance.now() - t0);
      requestAnimationFrame(() => setTimeout(() => {
        if (ready()) frameMs = Math.round(performance.now() - t0);
        else firstMs = null;
      }, 0));
    };
    seen();
    const mo = new MutationObserver((recs) => { changes += recs.length; last = performance.now(); seen(); });
    mo.observe(document.body, { subtree: true, childList: true });
    const check = () => {
      const now = performance.now();
      seen();
      if ((frameMs !== null && now - last >= quiet) || now - t0 > max) { mo.disconnect(); done({ firstMs, frameMs, settledMs: frameMs === null ? null : Math.round(last - t0), changes, timedOut: now - t0 > max }); }
      else setTimeout(check, 50);
    };
    setTimeout(check, 50);
  });
  addEventListener("keydown", () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => P.keys.push(performance.now() - t), 0)); }, true);
  window.__perf = P;
  return true;
})()`;

// ---- the fake model ------------------------------------------------------------------------------------------------------
/** A streamed Anthropic message of these blocks (text or tool_use), as a real one streams. @param {any[]} blocks @param {string} stop */
function streamOf(blocks, stop) {
  /** @type {string[]} */
  const out = [messageStart(`msg_${Math.random().toString(36).slice(2, 10)}`, MODEL)];
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      out.push(sse("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }));
      for (let i = 0; i < b.text.length; i += 400) out.push(sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: b.text.slice(i, i + 400) } }));
    } else {
      out.push(sse("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } }));
      out.push(sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } }));
    }
    out.push(sse("content_block_stop", { type: "content_block_stop", index }));
  });
  out.push(...messageEnd(stop, 120));
  return { sse: out };
}
/** @param {any} m */
const textOf = (m) => (typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((/** @type {any} */ b) => (b?.type === "text" ? b.text : "")).join("\n") : "");
/** @param {any} m */
const hasResults = (m) => Array.isArray(m?.content) && m.content.some((/** @type {any} */ b) => b?.type === "tool_result");
/** The words of the result a message carries for the call `id`, or null where it carries none. @param {any} m @param {string} id */
const resultOf = (m, id) => {
  const r = Array.isArray(m?.content) ? m.content.find((/** @type {any} */ b) => b?.type === "tool_result" && b.tool_use_id === id) : null;
  return r ? textOf(r) : null;
};
/** A turn's answer in markdown: a heading, words, a list, code, a table. @param {number} k */
function answerOf(k) {
  const fn = `parse${k}`;
  return [
    `## Step ${k}: the ${["parser", "lexer", "printer", "checker", "loader"][k % 5]} pass`,
    ``,
    `I read \`src/m${k % 8}.js\` and the build log, then wrote \`notes/n${k}.md\`. The ${k % 2 ? "slow" : "fast"} path now keeps its tokens in one buffer, so a long file is read once.`,
    ``,
    `- the reader stops at the first blank line of a block`,
    `- **${k % 3} warnings** left in the log, none new`,
    `- the cache key is the file's size and modification time`,
    ``,
    "```js",
    `export function ${fn}(text) {`,
    `  const out = [];`,
    `  for (let i = 0; i < text.length; i++) {`,
    `    const c = text.charCodeAt(i);`,
    `    if (c === 10) out.push(i);`,
    `  }`,
    `  return { lines: out.length + 1, ends: out, step: ${k} };`,
    `}`,
    "```",
    ``,
    `| file | before | after |`,
    `| --- | ---: | ---: |`,
    `| m${k % 8}.js | ${100 + k} ms | ${40 + (k % 17)} ms |`,
    `| log.txt | ${k * 3} lines | ${k * 2} lines |`,
    `| notes/n${k}.md | — | 30 lines |`,
  ].join("\n");
}
/**
 * The graph's 200 tasks, as a long chat's graph grows: 180 tasks of their own, each needing the one before and some the
 * seventh before (lines across the graph), and 4 steps of 5 sub-tasks each. Added over the chat's first four turns.
 * @param {number} part 0..3
 */
function tasksPart(part) {
  /** @param {number} i */
  const task = (i) => ({ id: `t${i}`, name: `Widget ${i}: the ${["parser", "lexer", "printer", "checker"][i % 4]} pass`, ...(i > 1 ? { needs: [`t${i - 1}`, ...(i > 7 && i % 3 === 0 ? [`t${i - 7}`] : [])] } : {}), writes: [`src/w${i}.js`] });
  if (part < 3) return { action: "add", ...(part === 0 ? { goal: "Make the widgets build fast and correct" } : {}), tasks: Array.from({ length: 60 }, (_, i) => task(part * 60 + i + 1)) };
  /** @type {any[]} */
  const tasks = [];
  for (let s = 1; s <= 4; s++) {
    tasks.push({ id: `s${s}`, name: `Step ${s}: release ${s}`, needs: [`t${s * 45}`] });
    for (let j = 1; j <= 5; j++) tasks.push({ id: `s${s}-${j}`, name: `Part ${j} of release ${s}`, under: `s${s}`, ...(j > 1 ? { needs: [`s${s}-${j - 1}`] } : {}) });
  }
  return { action: "add", tasks };
}
/**
 * A plan grown as a long session's grows (the owner's of 11-29: "when task graph grows, it becomes super super laggy to
 * pan it around"), shaped as the one that session had then: 60 tasks of its own in waves of ten, each needing one or two
 * of the wave before, and 8 steps whose sub-tasks — 5, 5, 21, 56, 10, 22, 21 and 16 of them — each need the one a wave of
 * 14 back. Most are done, the three small steps wholly (folded), the big ones open, a few tasks at work.
 */
const PLAN = { top: 60, topDone: 50, steps: [5, 5, 21, 56, 10, 22, 21, 16], stepsDone: [5, 5, 21, 55, 9, 12, 17, 6], wave: 14 };
/** What `PLAN` leaves at work: three tasks of its own and one sub-task of each step still open that its waves reach. */
const PLAN_RUNNING = ["p51", "p52", "p53", "s6-13", "s7-18", "s8-7"];
const PLAN_WORDS = ["the parser keeps its tokens in one buffer so a long file is read once", "the printer lays each line out at the width it is given", "the checker says each type error with where it began", "the lexer reads the file in one pass and keeps its places"];
/**
 * `PLAN`'s calls in order: its add, then each wave's start and done — the next wave's needs are the last wave's.
 * @returns {any[]}
 */
function planCalls() {
  /** @param {number} i 0-based */
  const top = (i) => ({
    id: `p${i + 1}`,
    name: `Widget ${i + 1}: ${PLAN_WORDS[i % 4]}`,
    ...(i >= 10 ? { needs: [`p${i - 9}`, ...(i % 3 === 0 ? [`p${i - 10 - ((i - 10) % 10) + (((i - 10) % 10) + 3) % 10 + 1}`] : [])] } : {}),
    writes: [`src/w${i + 1}.js`],
  });
  /** @type {any[]} */
  const tasks = Array.from({ length: PLAN.top }, (_, i) => top(i));
  /** @type {{ id: string, wave: number, done: boolean, runs: boolean }[]} */
  const each = tasks.map((t, i) => ({ id: t.id, wave: Math.floor(i / 10), done: i < PLAN.topDone, runs: PLAN_RUNNING.includes(t.id) }));
  PLAN.steps.forEach((n, k) => {
    const s = k + 1;
    tasks.push({ id: `s${s}`, name: `Step ${s}: release ${s} of the widgets, built, checked and said`, needs: [`p${s}`] });
    for (let j = 0; j < n; j++) {
      const id = `s${s}-${j + 1}`;
      tasks.push({ id, name: `Part ${j + 1} of release ${s}: ${PLAN_WORDS[(j + s) % 4]}`, under: `s${s}`, ...(j >= PLAN.wave ? { needs: [`s${s}-${j + 1 - PLAN.wave}`] } : {}) });
      each.push({ id, wave: 1 + Math.floor(j / PLAN.wave), done: j < PLAN.stepsDone[k], runs: PLAN_RUNNING.includes(id) });
    }
  });
  /** @type {any[]} */
  const calls = [{ action: "add", goal: "Make the widgets build fast and correct, release by release", tasks }];
  for (let w = 0; w <= Math.max(...each.map((e) => e.wave)); w++) {
    const starts = each.filter((e) => e.wave === w && (e.done || e.runs)).map((e) => e.id);
    const dones = each.filter((e) => e.wave === w && e.done).map((e) => ({ id: e.id, summary: `Done in wave ${w + 1}.` }));
    if (starts.length) calls.push({ action: "start", ids: starts });
    if (dones.length) calls.push({ action: "done", tasks: dones });
  }
  return calls;
}
/** How many rounds a turn at work on the graph (`WORK`, `BUSY`) moves it, a second apart. */
const WORK_ROUNDS = 24;
/** How many sub-agents an `AGENTS` turn launches. */
const AGENTS = 4;
/** How many rounds each of them (`CHECKS`) runs, a second apart: long enough to outlast the step's measures. */
const CHECK_ROUNDS = 240;
/** How many rounds a `WIDE` turn works, and the lines its commands and a `BUILD`'s print (about 9 KB). */
const WIDE_ROUNDS = 8;
const LONG_LINES = 2000;
/** How many sub-agents a `CREW` turn launches, and how many rounds each `BUILD` works before its report. */
const CREW = 3;
const BUILD_ROUNDS = 40;
/** The longest a `CREW` lead's wait lasts: the most the loop lets one ask (tools.js WAIT_MAX_SECONDS), far past the
 *  builders' whole work — the loop answers it the moment a report lands. */
const CREW_WAIT_SECONDS = 600;
/** The rounds each `BUILD` has worked, by its number: counted here, not read off its conversation, whose rounds the loop
 *  compacts at its line once their output fills it — a builder that counted its replies never came to its report. */
const built = new Map();
/** How long a `BUILD`'s model call takes, as a model's does: the builders' calls reach the page that follows their lead
 *  over its turn, as a builder's do, not all in its first seconds. */
const BUILD_PACE_MS = 1000;
/** The tasks the seed moves on as its turns go: started on one turn, done on the next, in order. */
const ORDER = Array.from({ length: 180 }, (_, i) => `t${i + 1}`);
/**
 * What the fake model answers Filament's agent loop: a seed turn (`SEED k`) reads, runs, writes and answers; a held turn
 * (`HOLD`) runs a command that takes its time; a short chat (`SMALL k`) answers at once. Any other call — a compaction's
 * summary, a title — takes the helpers' default answer.
 * @param {any} c
 */
function brain(c) {
  if (c.kind !== "anthropic") return undefined;
  const b = c.body || {};
  if (!Array.isArray(b.tools) || !b.tools.some((/** @type {any} */ t) => t?.name === "bash")) return undefined;
  const msgs = /** @type {any[]} */ (b.messages || []);
  let at = -1;
  /** @type {RegExpExecArray | null} */
  let hit = null;
  for (let i = msgs.length - 1; i >= 0 && at < 0; i--) {
    if (msgs[i]?.role !== "user" || hasResults(msgs[i])) continue;
    hit = /\b(SEED|SMALL|HOLD|SOAK|WORK|PLAN|BUSY|TICK|AGENTS|CHECKS|WIDE|CREW|BUILD|STREAM) (\d+)\b/.exec(textOf(msgs[i]));
    if (hit) at = i;
  }
  if (!hit) return undefined;
  const [, kind, nText] = hit;
  const k = Number(nText);
  const round = msgs.slice(at + 1).filter((m) => m?.role === "assistant").length;
  /** @param {any[]} blocks @param {string} stop */
  const say = (blocks, stop) => (b.stream ? streamOf(blocks, stop) : anthropicReply("", { model: MODEL, stop, blocks }));
  const text = (/** @type {string} */ words) => say([{ type: "text", text: words }], "end_turn");
  const tool = (/** @type {string} */ name, /** @type {any} */ input) => ({ type: "tool_use", id: `tu_${kind}${k}_${round}_${name}`, name, input });
  if (kind === "SMALL" || kind === "SOAK") return text(kind === "SOAK" ? answerOf(k) : `Done: chat ${k} has its answer.`);
  if (kind === "STREAM") {
    const answer = Array.from({ length: 40 }, (_, i) => answerOf(k + i)).join("\n\n");
    if (!b.stream) return text(answer);
    const chunks = streamOf([{ type: "text", text: answer }], "end_turn").sse;
    const encoder = new TextEncoder();
    let next = 0;
    return { body: new ReadableStream({
      async pull(controller) {
        await sleep(50);
        controller.enqueue(encoder.encode(chunks[next++]));
        if (next === chunks.length) controller.close();
      },
    }) };
  }
  if (kind === "HOLD") return round === 0 ? say([tool("bash", { command: "sleep 100" })], "tool_use") : text("The long command ended.");
  // The graph moved as an agent at work moves it: a step's part said anew each round, a second apart.
  if (kind === "WORK")
    return round < WORK_ROUNDS
      ? say([tool("tasks", { action: "change", tasks: [{ id: `s${1 + (round % 4)}-5`, goal: `Round ${round + 1}: what this part must make true, said again as the work moves.` }] }), tool("bash", { command: "sleep 1" })], "tool_use")
      : text("The graph's parts are said as they stand.");
  // `PLAN` laid out a call a round; `BUSY` moves it as agents at work move theirs, each running task said anew in turn.
  if (kind === "PLAN") {
    const calls = planCalls();
    return round < calls.length ? say([tool("tasks", calls[round])], "tool_use") : text("The plan is laid out as it stands.");
  }
  // `AGENTS`: sub-agents launched to run in the background, each at `CHECKS` of its own, as a person's agents work for them.
  if (kind === "AGENTS")
    return round === 0
      ? say(Array.from({ length: AGENTS }, (_, i) => ({ type: "tool_use", id: `tu_AGENTS${k}_${i}`, name: "agent", input: { description: `Checks ${i + 1}`, prompt: `CHECKS ${i + 1}: run the checks.`, run_in_background: true } })), "tool_use")
      : text("The agents are at work.");
  if (kind === "CHECKS") return round < CHECK_ROUNDS ? say([tool("bash", { command: "sleep 1" })], "tool_use") : text("The checks are done.");
  // `WIDE`: a turn as a person's working turns weigh — rounds of reads, commands with long output and writes, then a
  // long answer.
  if (kind === "WIDE")
    return round < WIDE_ROUNDS
      ? say([tool("read", { path: `src/m${round % 8}.js` }), tool("bash", { command: `seq 1 ${LONG_LINES}` }), tool("write", { path: `notes/w${k}-${round}.md`, content: answerOf(k * 10 + round).repeat(3) })], "tool_use")
      : text(Array.from({ length: 4 }, (_, i) => answerOf(k * 10 + i)).join("\n\n"));
  // `CREW`: sub-agents launched to build in the background, each at `BUILD` of its own, and waited for as a lead waits
  // for its builders (the loop's `wait`, tools.js WAIT_TOOL): again after each report, until the loop says none runs —
  // the turn ends holding every builder's calls. `BUILD`'s rounds print long output and end in a long report, as a
  // builder's do.
  if (kind === "CREW") {
    if (round === 0) return say(Array.from({ length: CREW }, (_, i) => ({ type: "tool_use", id: `tu_CREW${k}_${i}`, name: "agent", input: { description: `Build ${i + 1}`, prompt: `BUILD ${k * 10 + i}: build and check it.`, run_in_background: true } })), "tool_use");
    const waited = resultOf(msgs[msgs.length - 1], `tu_${kind}${k}_${round - 1}_wait`);
    return waited != null && /^(Nothing to wait for|Waited [^:]*: the turn is being stopped)/.test(waited) ? text("The builders are done.") : say([tool("wait", { seconds: CREW_WAIT_SECONDS })], "tool_use");
  }
  if (kind === "BUILD") {
    const done = built.get(k) || 0;
    if (done >= BUILD_ROUNDS) return sleep(BUILD_PACE_MS).then(() => text(Array.from({ length: 3 }, (_, i) => answerOf(k * 10 + i)).join("\n\n")));
    built.set(k, done + 1);
    return sleep(BUILD_PACE_MS).then(() => say([{ type: "tool_use", id: `tu_BUILD${k}_${done}_bash`, name: "bash", input: { command: `seq 1 ${LONG_LINES}` } }], "tool_use"));
  }
  // `TICK`: another chat at work, a command a second, as the chats beside the one a person looks at run.
  if (kind === "TICK") return round < WORK_ROUNDS ? say([tool("bash", { command: "sleep 1" })], "tool_use") : text("The ticks are done.");
  if (kind === "BUSY")
    return round < WORK_ROUNDS
      ? say([tool("tasks", { action: "change", tasks: [{ id: PLAN_RUNNING[round % PLAN_RUNNING.length], goal: `Round ${round + 1}: what this task must make true, said again as the work moves.` }] }), tool("bash", { command: "sleep 1" })], "tool_use")
      : text("The plan's tasks are said as they stand.");
  if (k <= 4) return round === 0 ? say([tool("tasks", tasksPart(k - 1))], "tool_use") : text(answerOf(k));
  const moved = ORDER[Math.floor((k - 5) / 2)];
  if (round === 0) {
    const calls = [tool("read", { path: `src/m${k % 8}.js` }), tool("bash", { command: `head -n ${40 + (k % 60)} log.txt` })];
    if (moved) calls.push(tool("tasks", (k - 5) % 2 ? { action: "done", tasks: [{ id: moved, summary: `Part done at turn ${k}.` }] } : { action: "start", ids: [moved] }));
    return say(calls, "tool_use");
  }
  if (round === 1 && k % 3) return say([tool("write", { path: `notes/n${k}.md`, content: Array.from({ length: 30 }, (_, i) => `- note ${i + 1} of turn ${k}: the step's finding, said in a line`).join("\n") + "\n" })], "tool_use");
  return text(answerOf(k));
}

// ---- the throwaway Filament ------------------------------------------------------------------------------------------------
/** @param {string} data @param {number} port @param {string} upstream @param {string} root */
function writeConfig(data, port, upstream, root) {
  if (port === LIVE_PORT) throw new Error("never the Filament you run");
  mkdirSync(data, { recursive: true });
  const cfg = /** @type {any} */ (defaultConfig());
  cfg.server.port = port;
  cfg.server.inboundKeys = [KEY];
  cfg.observability.logFile = "";
  cfg.memory = { enabled: true, folder: join(data, "mem"), models: { summarizer: "" }, autopilot: { enabled: false }, capture: { turns: true, learn: false }, commands: { enabled: true, prefix: "@mem" }, privacy: { encryptArchive: false } };
  cfg.upstreams = [{ id: "anthropic", name: "Anthropic", type: "anthropic", baseUrl: upstream, apiKey: "s", enabled: true, models: [MODEL] }];
  cfg.routes = [{ match: "claude-*", upstream: "anthropic", upstreamModel: "{model}", enabled: true }];
  cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "auto", roots: [root], readerModel: "" };
  writeFileSync(join(data, "config.json"), JSON.stringify(cfg));
  mkdirSync(join(data, "desktop"), { recursive: true });
  writeFileSync(join(data, "desktop", "settings.json"), JSON.stringify({ notify: false }));
  writeFileSync(join(data, "fake-engine-state.json"), JSON.stringify({ memories: [], canonical: [], seq: 1 }));
}
/** The project the chats work in: source files to read, a log to page through. @param {string} root */
function writeProject(root) {
  const widgets = join(root, "widgets");
  mkdirSync(join(widgets, "src"), { recursive: true });
  mkdirSync(join(widgets, "notes"), { recursive: true });
  for (let m = 0; m < 8; m++)
    writeFileSync(join(widgets, "src", `m${m}.js`), Array.from({ length: 150 }, (_, i) => (i % 10 === 0 ? `// the module's part ${i / 10}` : `export const v${i} = (x) => x * ${i} + ${m}; // line ${i + 1}`)).join("\n") + "\n");
  writeFileSync(join(widgets, "log.txt"), Array.from({ length: 200 }, (_, i) => `[build] ${String(i).padStart(4)} compiled src/m${i % 8}.js in ${(i * 7) % 90} ms${i % 23 === 0 ? " (warning: a slow path)" : ""}`).join("\n") + "\n");
  execFileSync("git", ["init", "-q"], { cwd: widgets, windowsHide: true });
  execFileSync("git", ["add", "-A"], { cwd: widgets, windowsHide: true });
  execFileSync("git", ["-c", "user.name=Perf", "-c", "user.email=perf@example.invalid", "commit", "-q", "-m", "widgets"], { cwd: widgets, windowsHide: true });
  return widgets;
}

/** @type {number[]} */
const mine = [];
const plainEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ELECTRON_/i.test(k)));
/** The app over `data`, its DevTools at `debug`. @param {string} data @param {{ debug?: number, args?: string[] }} o */
function launch(data, { debug, args = [] }) {
  const engine = JSON.stringify({ command: process.execPath, args: [FAKE_SIDECAR], env: { FAKE_SIDECAR_STATE: join(data, "fake-engine-state.json") } });
  const p = spawn(ELECTRON, [join(APP, "desktop", "main.js"), "--data-dir", data, "--disable-features=CalculateNativeWinOcclusion", ...(debug ? [`--remote-debugging-port=${debug}`] : []), ...args], { cwd: APP, env: { ...plainEnv(), FILAMENT_MEMORY_SIDECAR: engine }, stdio: "ignore", windowsHide: true });
  /** @type {number | null | undefined} */
  let exit;
  p.on("exit", (code) => (exit = code));
  if (p.pid) mine.push(p.pid);
  return { pid: /** @type {number} */ (p.pid), exited: () => exit !== undefined };
}
/** The app quit as a person quits it, and its end waited for. @param {string} data @param {{ pid: number, exited: () => boolean }} app */
async function quit(data, app) {
  const q = launch(data, { args: ["--quit"] });
  await until(() => q.exited(), 30000, "end of the quitting launch").catch(() => null);
  await until(() => app.exited(), 60000, "the app's end").catch(() => endTree(app.pid));
}
/** A call of the Filament at `port` over `data`, as a script of the person's makes it. @param {string} data @param {number} port @param {string} path @param {any} [body] */
async function call(data, port, path, body) {
  const origin = `http://127.0.0.1:${port}`;
  const r = await fetch(`${origin}${path}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", "x-api-key": KEY, authorization: `Bearer ${KEY}`, "x-filament-ui": "1", ...ownerHeaders(data, origin) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
/** The harness's page, drawn, its welcome and tips skipped as a person skips them. @param {number} debug @param {number} port */
async function harnessOf(debug, port) {
  const page = await until(async () => (await targetsOf(debug)).find((p) => p.type === "page" && p.url.startsWith(`http://127.0.0.1:${port}/ui/harness.html`)), 90000, "the harness's window");
  const t = await devtools(page.webSocketDebuggerUrl);
  await until(() => t.evaluate(`!!document.querySelector(".app-shell")`), 60000, "the harness drawn");
  for (const words of ["Skip for now", "Skip tips"]) {
    const b = `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
    await until(() => t.evaluate(`!!${b} || null`), 6000, words).catch(() => null);
    await t.evaluate(`(${b}?.click(), true)`);
  }
  await t.evaluate(INSTRUMENT);
  return t;
}

// ---- the seed ----------------------------------------------------------------------------------------------------------------
/** Seed `data` and `root`: the long chat, the left bar's chats. @param {string} data @param {string} root @param {string} upstream */
async function seed(data, root, upstream) {
  const port = await freePort();
  writeConfig(data, port, upstream, root);
  const widgets = writeProject(root);
  const app = launch(data, {});
  await until(() => call(data, port, "/api/state").catch(() => null), 90000, "an answer from the app's Filament");
  const t0 = Date.now();
  const long = String((await call(data, port, "/api/sessions", { cwd: widgets, model: MODEL, title: "The long chat" })).id);
  const turn = (/** @type {string} */ id, /** @type {string} */ content) => call(data, port, `/api/sessions/${encodeURIComponent(id)}/turns`, { content, stream: false });
  for (let k = 1; k <= TURNS; k++) {
    await turn(long, `SEED ${k}: go on with the widgets' work — step ${k}, as the plan says.`);
    if (k % 25 === 0) console.log(`  seeded ${k} of ${TURNS} turns (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  /** @type {string[]} */
  const smalls = [];
  for (let i = 0; i < CHATS; i += 4)
    await Promise.all(
      Array.from({ length: Math.min(4, CHATS - i) }, async (_, j) => {
        const k = i + j + 1;
        const id = String((await call(data, port, "/api/sessions", { cwd: widgets, model: MODEL, title: `Chat ${k} about widget ${k % 13}` })).id);
        await turn(id, `SMALL ${k}: a question about widget ${k}.`);
        await turn(id, `SMALL ${k}: and one more.`);
        smalls.push(id);
      }),
    );
  // The long chat the latest, at the left bar's top, as the one worked in is.
  await turn(long, `SEED ${TURNS + 1}: one more step.`);
  console.log(`seeded ${TURNS + 1} turns and ${CHATS} chats in ${Math.round((Date.now() - t0) / 1000)} s`);
  writeFileSync(join(data, "perf-seed.json"), JSON.stringify({ long, small: smalls[smalls.length - 1], widgets, turns: TURNS + 1, chats: CHATS }));
  await quit(data, app);
}

// ---- the measures ----------------------------------------------------------------------------------------------------------
/** @param {string} data @param {any} seeded */
async function measure(data, seeded) {
  const port = await freePort();
  const debug = await freePort();
  const cfg = JSON.parse(readFileSync(join(data, "config.json"), "utf8"));
  cfg.server.port = port;
  // The seed's absolute archive path would send every new turn back into the seed.
  cfg.memory.folder = join(data, "mem");
  cfg.upstreams[0].baseUrl = up.url;
  // The long chat stands near its window's compaction line: the turns a measure adds make room as they cross it (the
  // fake answers a compaction's call), never stop to ask.
  cfg.sessions = { ...cfg.sessions, defaults: { ...cfg.sessions?.defaults, context: { ...cfg.sessions?.defaults?.context, compaction: { ...cfg.sessions?.defaults?.context?.compaction, mode: "auto" } } } };
  writeFileSync(join(data, "config.json"), JSON.stringify(cfg));
  /** @type {Record<string, any>} */
  const r = { app: APP, commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: APP, encoding: "utf8" }).trim(), turns: seeded.turns, chats: seeded.chats };
  const started = Date.now();
  const app = launch(data, { debug });
  const t = await harnessOf(debug, port);
  // A chat's row in the left bar: under its project, or in Now (opened, as a person opens it, where it is folded).
  const NOW_OPEN = `(() => { const h = document.querySelector("button.lb-sec.now-head"); if (h && h.getAttribute("aria-expanded") !== "true") h.click(); return true })()`;
  const row = (/** @type {string} */ id) => `(${NOW_OPEN}, document.querySelector(${JSON.stringify(`.sess-row[data-key="chat:${id}"]`)}) || document.querySelector(${JSON.stringify(`.now-row[data-chain="${id}"]`)}))`;
  await until(() => t.evaluate(`!!${row(seeded.long)} || null`), 60000, "the long chat's row in the left bar").catch(async (e) => {
    const bar = await t.evaluate(`({ rows: [...document.querySelectorAll(".sess-row, .now-row")].map((r) => r.getAttribute("data-key") || r.getAttribute("data-chain")).slice(0, 16), heads: [...document.querySelectorAll(".lb-sec")].map((h) => h.textContent.trim().slice(0, 40)).slice(0, 12), hash: location.hash })`).catch(() => null);
    throw new Error(`${e.message}; the left bar: ${JSON.stringify(bar)}`);
  });
  r.boot = { toLeftBarMs: Date.now() - started, window: await t.evaluate(`[innerWidth, innerHeight]`) };
  await t.send("Performance.enable");
  await t.send("Network.enable");
  const bytes = bytesWatch(t);
  const feed = feedWatch(t);
  await sleep(3000);
  const profiler = PROFILE ? profileWatch(t) : null;
  /**
   * One measure: its readings kept under `name`, or what stopped it — the others go on. With --profile, where its script
   * time went too (`profileWatch`).
   * @param {string} name @param {() => Promise<any>} fn
   */
  const step = async (name, fn) => {
    if (!ONLY.has(name)) return;
    console.log(`  ${name}…`);
    await profiler?.start();
    try {
      r[name] = { ...(r[name] || {}), ...(await fn()) };
    } catch (/** @type {any} */ e) {
      r[name] = { ...(r[name] || {}), error: String(e?.message || e) };
      console.log(`  ${name}: ${r[name].error}`);
    }
    if (profiler) r[name].profile = await profiler.stop().catch((e) => ({ error: String(e?.message || e) }));
  };
  await step("boot", async () => ({ kept: await keptOf(t), processes: Object.fromEntries(Object.entries(partsOf(app.pid, port)).map(([k, p]) => [k, memOf(p)])) }));

  /** A chat opened from its left-bar row (its address where no row shows it), timed until its turns are drawn and the page is quiet. @param {string} id @param {{ quiet?: number, empty?: boolean }} [opts] */
  const open = async (id, { quiet = 400, empty = false } = {}) => {
    const before = await metricsOf(t);
    bytes.start();
    const s = await t.evaluate(`(async () => {
      const P = window.__perf, id = ${JSON.stringify(id)};
      const previous = location.hash.split("/")[2] === id ? null : document.querySelector(".transcript section.turn");
      const t0 = performance.now();
      const row = ${row(id)};
      if (row) row.click(); else location.hash = "#/task/" + id;
      const s = await P.settle(id, t0, previous, ${quiet}, 60000, ${empty});
      return { ...s, byRow: !!row, long: P.longSince(t0) };
    })()`);
    const after = await metricsOf(t);
    const read = bytes.stop();
    if (s.frameMs === null) throw new Error("the requested chat did not draw in time");
    return { ...s, work: workOf(before, after), read };
  };
  await step("open", async () => {
    // Its first open, then back and forth with a short chat: the long chat held by the page from then on.
    const first = await open(seeded.long);
    const again = [];
    for (let i = 0; i < 4; i++) {
      await open(seeded.small);
      again.push(await open(seeded.long));
    }
    const slowest = again.reduce((a, b) => (b.frameMs > a.frameMs ? b : a));
    return { first, again: again.map((a) => a.settledMs), frames: again.map((a) => a.frameMs), againWork: again[again.length - 1], slowest };
  });
  /** Return with the long chat still on the shelf, then with it evicted. @param {string[]} via */
  const switches = async (via) => {
    await open(seeded.long);
    for (const id of via) await open(id);
    await open(seeded.long);
    const k0 = await keptOf(t);
    const short = [], long = [];
    for (let i = 0; i < 20; i++) {
      for (const id of via) short.push(await open(id));
      long.push(await open(seeded.long));
    }
    const k1 = await keptOf(t);
    /** @param {any[]} rows */
    const timings = (rows) => ({
      frameMs: spread(rows.map((s) => s.frameMs)),
      firstMs: spread(rows.map((s) => s.firstMs)),
      settledMs: spread(rows.map((s) => s.settledMs)),
      samples: rows.map(({ frameMs, firstMs, settledMs, timedOut, byRow, long, work }) => ({ frameMs, firstMs, settledMs, timedOut, byRow, long, work })),
    });
    return { short: timings(short), long: timings(long), before: k0, after20: k1, heapGrowthMB: Math.round((k1.heapMB - k0.heapMB) * 10) / 10, nodeGrowth: k1.nodes - k0.nodes, listenerGrowth: k1.listeners - k0.listeners };
  };
  await step("switch", () => switches([seeded.small]));
  await step("cycle", async () => {
    const { sessions } = await call(data, port, "/api/memory/sessions?limit=20&client=harness");
    const third = sessions.find((/** @type {any} */ s) => s.id !== seeded.long && s.id !== seeded.small);
    if (!third) throw new Error("cycle needs at least two short chats");
    return switches([seeded.small, third.id]);
  });
  await step("elsewhere", async () => {
    // Turns ending in a chat not on screen, the long one shown: each end the page hears reads the left bar's lists again
    // and draws it (sidebar.js `loadSoon`). The page's work from a turn's start until a while after its end, and what it
    // asked the server.
    await open(seeded.long);
    await sleep(1500);
    const ends = [];
    const before = await metricsOf(t);
    bytes.start();
    for (let i = 1; i <= 8; i++) {
      const m0 = await metricsOf(t);
      await call(data, port, `/api/sessions/${encodeURIComponent(seeded.small)}/turns`, { content: `SMALL ${900 + i}: answer again.`, stream: false });
      await sleep(2500);
      ends.push(workOf(m0, await metricsOf(t)));
    }
    const read = bytes.stop();
    const after = await metricsOf(t);
    return { turns: ends.length, taskMs: spread(ends.map((e) => e.taskMs)), scriptMs: spread(ends.map((e) => e.scriptMs)), layouts: spread(ends.map((e) => e.layouts)), work: workOf(before, after), read };
  });
  await step("type", async () => {
    await open(seeded.long);
    await t.evaluate(`(() => { const b = document.querySelector(".composer-input"); b.focus(); window.__perf.keys.length = 0; return true })()`);
    const before = await metricsOf(t);
    const words = "the parser keeps its tokens in one buffer so a long file is read once and the cache key is its size ";
    for (const ch of words) {
      await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch });
      await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
      await sleep(60);
    }
    await sleep(500);
    const after = await metricsOf(t);
    const keys = await t.evaluate(`window.__perf.keys.slice()`);
    const read = { keys: words.length, toFrame: spread(keys), work: workOf(before, after), perKeyScriptMs: Math.round(((after.ScriptDuration - before.ScriptDuration) * 1000 * 10) / words.length) / 10, perKeyLayouts: Math.round(((after.LayoutCount - before.LayoutCount) / words.length) * 10) / 10 };
    // The draft emptied, as a person would.
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    return read;
  });
  /** Where the canvas's scroller stands, and how far it can scroll each way. */
  const VIEW = `(() => { const v = document.querySelector(".tg-canvas-view"); return v ? { left: v.scrollLeft, top: v.scrollTop, w: v.scrollWidth - v.clientWidth, h: v.scrollHeight - v.clientHeight } : null })()`;
  /** The Plan's graph drawn whole anew since it was last read, counted as the page's drawings replace one another (views/plan.js `drawAs`). */
  const DRAWS = `(() => {
    const inner = document.querySelector(".pv-inner");
    if (!inner) return null;
    if (window.__perfDraws?.inner !== inner) {
      window.__perfDraws?.watch.disconnect();
      const d = { inner, n: 0, watch: new MutationObserver((ms) => { for (const m of ms) for (const k of m.addedNodes) if (k.classList?.contains("tg-view")) d.n++; }) };
      d.watch.observe(inner, { childList: true });
      window.__perfDraws = d;
    }
    const n = window.__perfDraws.n;
    window.__perfDraws.n = 0;
    return n;
  })()`;
  /**
   * The Plan's graph zoomed in until it overflows its canvas, as a person reads a grown one, then dragged three times and
   * zoomed, each frame's gap kept, and put back at Fit. A graph that fits its canvas pans nowhere: `room` says the canvas
   * could move, `moved` how far the drags moved it.
   */
  const pan = async () => {
    const at = await t.evaluate(`(() => { const v = document.querySelector(".tg-canvas-view") || document.querySelector(".pv-scroll"); if (!v) return null; const b = v.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height } })()`);
    if (!at) return { error: "no graph drawn" };
    for (let i = 0; i < 4; i++) {
      await t.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: -120 });
      await sleep(60);
    }
    await sleep(1500);
    const room = await t.evaluate(VIEW);
    let moved = 0;
    await t.evaluate(DRAWS);
    const before = await metricsOf(t);
    const t0 = await t.evaluate(`(window.__perf.startFrames(), performance.now())`);
    for (let d = 0; d < 3; d++) {
      const from = await t.evaluate(VIEW);
      await t.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 40; i++) {
        await t.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x - i * 9 * (d % 2 ? -1 : 1), y: at.y - i * 5, button: "left", buttons: 1 });
        await sleep(16);
      }
      const to = await t.evaluate(VIEW);
      await t.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
      if (from && to) moved += Math.abs(to.left - from.left) + Math.abs(to.top - from.top);
      await sleep(300);
    }
    const dragGaps = await t.evaluate(`window.__perf.stopFrames()`);
    const dragDraws = await t.evaluate(DRAWS);
    await t.evaluate(`(window.__perf.startFrames(), true)`);
    for (let i = 0; i < 16; i++) {
      await t.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: i < 8 ? -120 : 120 });
      await sleep(30);
    }
    await sleep(500);
    const zoomGaps = await t.evaluate(`window.__perf.stopFrames()`);
    const zoomDraws = await t.evaluate(DRAWS);
    const after = await metricsOf(t);
    const long = await t.evaluate(`window.__perf.longSince(${t0})`);
    await t.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Fit"); b?.click(); return !!b })()`);
    await sleep(800);
    return { room, moved, drag: spread(dragGaps), dragOver50: dragGaps.filter((/** @type {number} */ g) => g > 50).length, zoom: spread(zoomGaps), zoomOver50: zoomGaps.filter((/** @type {number} */ g) => g > 50).length, draws: { drag: dragDraws, zoom: zoomDraws }, long, work: workOf(before, after) };
  };
  /** The graph's boxes once their count has stood a second: the Plan draws in steps, finished steps folded. */
  const settledNodes = async () => {
    let was = -1;
    let n = 0;
    for (let i = 0; i < 30 && (n < 20 || n !== was); i++) {
      was = n;
      await sleep(1000);
      n = await t.evaluate(`document.querySelectorAll(".tg-node").length`);
    }
    return n;
  };
  const toPlan = async (id = seeded.long) => {
    await t.evaluate(`(location.hash = "#/task/${id}/plan", true)`);
    const n = await settledNodes();
    if (n < 20) {
      const seen = await t.evaluate(`({ nodes: document.querySelectorAll(".tg-node").length, hash: location.hash, said: (document.querySelector(".pv-scroll, .plan-view, .views-body") || document.body).textContent.trim().slice(0, 300) })`).catch(() => null);
      throw new Error(`no the Plan's graph after 30 s; the page: ${JSON.stringify(seen)}`);
    }
    return n;
  };
  /** The finished steps shown too (the Plan's Show them), as a person reading back the whole graph has it. */
  const unfold = async () => {
    // The fold's row is its button, "Show them" after its words (task-graph.js `foldRowOf`).
    await t.evaluate(`(() => { const b = document.querySelector("button.tg-fold[aria-expanded='false']"); b?.click(); return !!b })()`);
    return settledNodes();
  };
  /** The page's running animations by kind — its name, what it moves, the element it moves —, in the page as `__perfKinds()`. */
  const KINDS = `window.__perfKinds = () => {
      const by = new Map();
      for (const a of document.getAnimations()) {
        if (a.playState !== "running") continue;
        const el = a.effect?.target || null;
        const props = [...new Set((a.effect?.getKeyframes?.() || []).flatMap((k) => Object.keys(k).filter((p) => !["offset", "computedOffset", "easing", "composite"].includes(p))))].sort();
        const cls = el && typeof el.className === "string" ? el.className.trim().split(/\\s+/).slice(0, 3).join(".") : el?.getAttribute?.("class") || "";
        const on = el ? el.tagName.toLowerCase() + (cls ? "." + cls : "") + (a.effect?.pseudoElement || "") : null;
        const key = (a.animationName || a.constructor.name) + " " + props.join(",") + " " + on;
        const had = by.get(key) || { key, name: a.animationName || a.constructor.name, props, on, count: 0, seen: 0, all: [] };
        had.count++;
        had.all.push(a);
        if (el && el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false) had.seen++;
        by.set(key, had);
      }
      return [...by.values()].sort((x, y) => y.count - x.count);
    }`;
  /** The page's animations running now, by kind: those that move no composited property cost a style and a paint each frame. */
  const animations = () => t.evaluate(`(${KINDS}, window.__perfKinds().map(({ all, ...k }) => k))`);
  /**
   * How far each turning box's centre lies from its icon's, in px, read at the turn's start: a box its icon fills turns
   * it in place, as the icon turned itself. The worst of each kind.
   */
  const centres = () => t.evaluate(`(${KINDS}, window.__perfKinds().filter((k) => k.props.includes("transform")).map((k) => {
      let worst = null;
      for (const a of k.all) {
        const el = a.effect?.target;
        const icon = !a.effect?.pseudoElement && el?.querySelector?.("svg");
        if (!icon) continue;
        const at = a.currentTime;
        a.pause();
        a.currentTime = 0;
        const b = el.getBoundingClientRect(), i = icon.getBoundingClientRect();
        const off = Math.max(Math.abs(b.left + b.width / 2 - (i.left + i.width / 2)), Math.abs(b.top + b.height / 2 - (i.top + i.height / 2)));
        worst = Math.max(worst ?? 0, Math.round(off * 10) / 10);
        a.currentTime = at;
        a.play();
      }
      return { kind: k.key, offPx: worst };
    }))`);
  /**
   * What each kind of running animation costs the page: the style recalcs a second with all running, then with each
   * kind paused in turn for `ms`, played again after.
   * @param {number} ms
   */
  const blame = async (ms = 5000) => {
    /** The style recalcs a second, and the page's and the GPU's CPU, over `ms`. */
    const perSecond = async () => {
      const a = partsOf(app.pid, port);
      const m0 = await metricsOf(t);
      await sleep(ms);
      const m1 = await metricsOf(t);
      const b = partsOf(app.pid, port);
      /** @param {Proc | null} x @param {Proc | null} y */
      const pct = (x, y) => (x && y ? Math.round(((y.cpu - x.cpu) / (ms / 1000)) * 1000) / 10 : null);
      return { styles: Math.round(workOf(m0, m1).styles / (ms / 1000)), pageCpuPct: pct(a.page, b.page), gpuCpuPct: pct(a.gpu, b.gpu) };
    };
    const kinds = await animations();
    const all = await perSecond();
    // Any one kind the page's thread runs restyles every frame, whatever else runs: each kind is run alone, the rest paused.
    const each = [];
    for (const k of kinds) {
      await t.evaluate(`(${KINDS}, window.__perfKinds().forEach((x) => x.key !== ${JSON.stringify(k.key)} && x.all.forEach((a) => a.pause())), true)`);
      const alone = await perSecond();
      await t.evaluate(`(document.getAnimations().forEach((a) => a.playState === "paused" && a.play()), true)`);
      each.push({ kind: k.key, stylesPerSecondAlone: alone });
    }
    await t.evaluate(`(document.getAnimations().forEach((a) => a.pause()), true)`);
    const none = await perSecond();
    await t.evaluate(`(document.getAnimations().forEach((a) => a.playState === "paused" && a.play()), true)`);
    return { stylesPerSecond: all, noneRunning: none, each };
  };
  /**
   * How often the page's own functions ran over `ms`, the most first: V8's counts (precise coverage), each named by its
   * file, line and name, and how many times a second. Counting slows what it counts, so its window is one of its own,
   * apart from the measures of time; a page slowed draws fewer frames, so what runs once a frame counts low beside what
   * runs at each message — its figures say what runs and how much more than another, not how often unwatched.
   * @param {number} ms @param {number} [n]
   */
  const calls = async (ms, n = 40) => {
    await t.send("Profiler.enable");
    await t.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    await t.send("Profiler.takePreciseCoverage");
    await sleep(ms);
    const { result } = await t.send("Profiler.takePreciseCoverage");
    await t.send("Profiler.stopPreciseCoverage");
    await t.send("Debugger.enable");
    /** @type {[string, number][]} */
    const ran = [];
    try {
      for (const s of result) {
        const file = s.url ? new URL(s.url, "http://x").pathname.replace(/^.*\/(src|ui|desktop)\//, "$1/") : "";
        if (!/^ui\//.test(file)) continue;
        const fns = s.functions.filter((/** @type {any} */ f) => f.ranges[0]?.count > 0 && f.ranges[0].startOffset > 0);
        if (!fns.length) continue;
        const { scriptSource } = await t.send("Debugger.getScriptSource", { scriptId: s.scriptId });
        const starts = [0];
        for (let i = scriptSource.indexOf("\n"); i >= 0; i = scriptSource.indexOf("\n", i + 1)) starts.push(i + 1);
        /** @param {number} at */
        const lineOf = (at) => {
          let lo = 0;
          let hi = starts.length - 1;
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= at) lo = mid;
            else hi = mid - 1;
          }
          return lo + 1;
        };
        for (const f of fns) ran.push([`${file.replace(/^ui\/b\/[^/]+\//, "")}:${lineOf(f.ranges[0].startOffset)} ${f.functionName || "(anonymous)"}`, f.ranges[0].count]);
      }
    } finally {
      await t.send("Debugger.disable");
    }
    return { seconds: ms / 1000, top: ran.sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => `${Math.round((c / (ms / 1000)) * 10) / 10}/s ${k}`) };
  };
  /** The page's and the server's work over `ms` at rest, as Windows counts their CPU. @param {number} ms */
  const rest = async (ms) => {
    const a = partsOf(app.pid, port);
    const m0 = await metricsOf(t);
    await sleep(ms);
    const m1 = await metricsOf(t);
    const b = partsOf(app.pid, port);
    /** @param {Proc | null} x @param {Proc | null} y */
    const pct = (x, y) => (x && y ? Math.round(((y.cpu - x.cpu) / (ms / 1000)) * 1000) / 10 : null);
    return { seconds: ms / 1000, pageCpuPct: pct(a.page, b.page), gpuCpuPct: pct(a.gpu, b.gpu), serverCpuPct: pct(a.server, b.server), mainCpuPct: pct(a.main, b.main), pageWork: workOf(m0, m1) };
  };
  await step("graph", async () => {
    const nodes = await toPlan();
    const idle = await pan();
    const whole = await unfold();
    return { nodes, idle, wholeNodes: whole, wholeIdle: await pan() };
  });
  await step("idle", async () => {
    await open(seeded.long);
    await sleep(2000);
    return { chat: await rest(20000), animations: await animations() };
  });
  await step("busy", async () => {
    // A turn at work in the long chat: the page hears it and paints its work, as while an agent works for you.
    const held = call(data, port, `/api/sessions/${encodeURIComponent(seeded.long)}/turns`, { content: "HOLD 1: run the long command.", stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    await sleep(4000);
    await open(seeded.long);
    const chat = await rest(12000);
    const moving = await animations();
    const turning = await centres();
    const costs = await blame();
    await toPlan().catch(() => null);
    const graph = await pan();
    const plan = await rest(10000);
    const planMoving = await animations();
    const planTurning = await centres();
    await held;
    return { chat, animations: moving, centres: turning, blame: costs, graph, plan, planAnimations: planMoving, planCentres: planTurning };
  });
  await step("working", async () => {
    // An agent at work on the graph: a task said anew each second while the person pans the Plan (the owner's of 11-29:
    // "when task graph grows, it becomes super super laggy to pan it around").
    const going = call(data, port, `/api/sessions/${encodeURIComponent(seeded.long)}/turns`, { content: "WORK 1: move the graph's parts on.", stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    await sleep(3000);
    const nodes = await toPlan();
    const graph = await pan();
    const plan = await rest(8000);
    const moving = await animations();
    await going;
    return { nodes, graph, plan, animations: moving };
  });
  await step("plan", async () => {
    // A plan grown as a long session's grows (`PLAN`), in a chat of its own: dragged and zoomed at rest, then while an
    // agent says a running task anew each second.
    const id = String((await call(data, port, "/api/sessions", { cwd: seeded.widgets, model: MODEL, title: "The plan chat" })).id);
    await call(data, port, `/api/sessions/${encodeURIComponent(id)}/turns`, { content: "PLAN 1: lay the whole plan out.", stream: false });
    const nodes = await toPlan(id);
    const head = await t.evaluate(`(document.querySelector(".pv-scroll, .plan-view") || document.body).textContent.replace(/\\s+/g, " ").trim().slice(0, 200)`);
    const idle = await pan();
    const going = call(data, port, `/api/sessions/${encodeURIComponent(id)}/turns`, { content: "BUSY 1: move the plan on.", stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    await sleep(3000);
    const working = await pan();
    const plan = await rest(8000);
    await going;
    // The whole of it, its finished steps shown as a person reading it back has them, an agent at work on it again.
    const wholeNodes = await unfold();
    const wholeIdle = await pan();
    const again = call(data, port, `/api/sessions/${encodeURIComponent(id)}/turns`, { content: "BUSY 2: move the plan on.", stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    await sleep(3000);
    const wholeWorking = await pan();
    const wholePlan = await rest(8000);
    await again;
    // Six other chats at work beside it, a command a second each, as a person's other chats run while they pan; the
    // plan's own agent at work too.
    const crowd = await Promise.all(Array.from({ length: 6 }, async (_, i) => String((await call(data, port, "/api/sessions", { cwd: seeded.widgets, model: MODEL, title: `Beside ${i + 1}` })).id)));
    const ticking = crowd.map((c, i) => call(data, port, `/api/sessions/${encodeURIComponent(c)}/turns`, { content: `TICK ${i + 1}: run the checks.`, stream: false }).catch((e) => ({ error: String(e?.message || e) })));
    const third = call(data, port, `/api/sessions/${encodeURIComponent(id)}/turns`, { content: "BUSY 3: move the plan on.", stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    await sleep(4000);
    const crowdWorking = await pan();
    const crowdPlan = await rest(8000);
    await Promise.all([third, ...ticking]);
    return { nodes, head, idle, working, plan, wholeNodes, wholeIdle, wholeWorking, wholePlan, crowd: ticking.length, crowdWorking, crowdPlan };
  });
  /**
   * A chat's sub-agents start without a card's yes: Parallelize tasks on in that chat alone, written from the app's window
   * through the page's own client, as the person's switch writes it — Filament refuses it from another program. Other
   * chats keep the setting off.
   * @param {string} id
   */
  const parallelize = (id) =>
    t.evaluate(`(async () => {
      const at = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\\/harness\\/lib\\/api\\.js$/.test(new URL(n).pathname));
      const { api } = await import(at);
      await api(${JSON.stringify(`/sessions/${encodeURIComponent(id)}/settings`)}, { method: "PATCH", body: { patch: { subagents: { parallelize: true } } } });
      return true;
    })()`);
  /** A chat's sub-agents. @param {string} id */
  const agentsOf = async (id) => /** @type {any[]} */ ((await call(data, port, `/api/sessions/${encodeURIComponent(id)}/subagents`))?.subagents || []);
  /** A chat's sub-agents at work stopped; the answer names those that would not stop. @param {string} id */
  const stopAgents = async (id) => {
    /** @type {string[]} */
    const unstopped = [];
    for (const s of await agentsOf(id)) {
      if (s.status !== "running") continue;
      await call(data, port, `/api/sessions/${encodeURIComponent(id)}/subagents/${encodeURIComponent(s.id)}/stop`, {}).catch((/** @type {any} */ e) => unstopped.push(`${s.id}: ${String(e?.message || e)}`));
    }
    return unstopped;
  };
  await step("agents", async () => {
    // Sub-agents at work in a chat of their own, a command a second each, each round a word of its progress the page
    // hears (sa_f705b170 A5): a chat with none first, then the agents' chat shown, then another chat open — and what each
    // function of the page ran how often (`calls`), what each kind of animation costs (`blame`).
    const id = String((await call(data, port, "/api/sessions", { cwd: seeded.widgets, model: MODEL, title: "The agents chat" })).id);
    const quiet = String((await call(data, port, "/api/sessions", { cwd: seeded.widgets, model: MODEL, title: "A quiet chat" })).id);
    await parallelize(id);
    /** A rest, with what the feed sent the page and what the page read meanwhile. @param {number} ms */
    const heard = async (ms) => {
      feed.start();
      bytes.start();
      const at = await rest(ms);
      return { ...at, feed: feed.stop(), reads: bytes.stop() };
    };
    await call(data, port, `/api/sessions/${encodeURIComponent(quiet)}/turns`, { content: "SMALL 999: a question.", stream: false });
    await open(quiet);
    await sleep(2000);
    const none = await heard(8000);
    const going = call(data, port, `/api/sessions/${encodeURIComponent(id)}/turns`, { content: "AGENTS 1: run the checks beside me.", stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    await sleep(4000);
    const working = async () => (await agentsOf(id)).filter((s) => s.status === "running").length;
    await open(id);
    await sleep(1000);
    const runningShown = await working();
    const shown = await heard(8000);
    const moving = await animations();
    const shownCalls = await calls(5000, 80);
    await open(quiet);
    await sleep(1000);
    const runningElsewhere = await working();
    const elsewhere = await heard(6000);
    const elsewhereMoving = await animations();
    const elsewhereCalls = await calls(5000, 50);
    await open(id);
    await sleep(1000);
    const costs = await blame(3000);
    const atEnd = (await agentsOf(id)).map((s) => s.status);
    await going;
    // Stopped, so the steps after measure no agent of this one; one that would not stop is said.
    const unstopped = await stopAgents(id);
    return { agents: AGENTS, runningShown, runningElsewhere, atEnd, none, shown, animations: moving, calls: shownCalls, elsewhere, elsewhereAnimations: elsewhereMoving, elsewhereCalls, blame: costs, ...(unstopped.length ? { unstopped } : {}) };
  });
  await step("soak", async () => {
    // Turns added to the chat kept open: what the page keeps per turn, and a turn's end as it grows.
    await open(seeded.long);
    const k0 = await keptOf(t);
    const ends = [];
    bytes.start();
    for (let i = 1; i <= 30; i++) {
      const m0 = await metricsOf(t);
      await call(data, port, `/api/sessions/${encodeURIComponent(seeded.long)}/turns`, { content: `SOAK ${i}: say where the work stands.`, stream: false });
      await sleep(1500);
      ends.push(workOf(m0, await metricsOf(t)));
    }
    const read = bytes.stop();
    const k1 = await keptOf(t);
    return {
      turns: 30,
      before: k0,
      after: k1,
      heapPerTurnKB: Math.round(((k1.heapMB - k0.heapMB) * 1024) / 30),
      nodesPerTurn: Math.round((k1.nodes - k0.nodes) / 30),
      pageMsPerTurn: spread(ends.map((e) => e.taskMs)),
      scriptMsPerTurn: spread(ends.map((e) => e.scriptMs)),
      layoutsPerTurn: spread(ends.map((e) => e.layouts)),
      styleMsPerTurn: spread(ends.map((e) => e.styleMs)),
      read,
      processes: Object.fromEntries(Object.entries(partsOf(app.pid, port)).map(([k, p]) => [k, memOf(p)])),
    };
  });
  await step("day", async () => {
    // A person's working day, a round at a time (the window's memory, 12-02: the owner's window held 56 MB of JS at its
    // start and 287 MB eight hours on, even with a short chat shown): builders at work in a chat shown, their lead sent
    // from the page and waiting for them (`CREW`, `sendHere`), the long chat with working turns added (`WIDE`), its Plan,
    // a few short chats, and back. What the page keeps after each round, a short chat shown, and what the lead's run held
    // at its end (`runHeld`); with --heap, the first and last rounds' snapshots kept and what grew between them by kind.
    const id = String((await call(data, port, "/api/sessions", { cwd: seeded.widgets, model: MODEL, title: "The day's agents" })).id);
    await parallelize(id);
    /** @type {string[]} */
    const asides = [];
    for (let i = 1; i <= 3; i++) {
      const aside = String((await call(data, port, "/api/sessions", { cwd: seeded.widgets, model: MODEL, title: `An aside ${i}` })).id);
      await call(data, port, `/api/sessions/${encodeURIComponent(aside)}/turns`, { content: `SMALL ${900 + i}: a question.`, stream: false });
      asides.push(aside);
    }
    const turn = (/** @type {string} */ chat, /** @type {string} */ content) => call(data, port, `/api/sessions/${encodeURIComponent(chat)}/turns`, { content, stream: false }).catch((e) => ({ error: String(e?.message || e) }));
    /**
     * A turn sent from the page as the owner sends their lead's: typed into the shown chat's box and sent, the page
     * following its run from its first event, carried by its reply (app.js sendMessage). A turn posted whole names its
     * run only as it ends (sessions/service.js `watchHead`): the page read it from its log meanwhile, and followed it at
     * its end or never. → once the session runs it, `ended`: settled once the session holds it and runs none.
     * @param {string} chat @param {string} content
     */
    const sendHere = async (chat, content) => {
      const at = `/api/sessions/${encodeURIComponent(chat)}`;
      const newest = async () => Number((await call(data, port, `${at}/transcript?work=0`))?.turns?.at(-1)?.n) || 0;
      const live = async () => !!(await call(data, port, `${at}/live-state`))?.live;
      const was = await newest();
      await t.evaluate(`(document.querySelector(".composer .composer-input").focus(), true)`);
      await t.send("Input.insertText", { text: content });
      await t.evaluate(`(document.querySelector(".composer button.send").click(), true)`);
      await until(async () => (await live()) || (await newest()) > was, 30000, "turn the page sent");
      return {
        ended: (async () => {
          for (const end = Date.now() + 30 * 60000; (await live()) || (await newest()) <= was; await sleep(1000))
            if (Date.now() > end) throw new Error("the turn the page sent did not end in 30 minutes");
        })(),
      };
    };
    /**
     * What a chat's newest turn's run holds, as a page that followed it aligned it: its sub-agents' events by kind, and
     * the turn's own calls by name. @param {string} chat
     */
    const runHeld = async (chat) => {
      const turns = (await call(data, port, `/api/sessions/${encodeURIComponent(chat)}/transcript?work=0`))?.turns || [];
      const run = String(turns[turns.length - 1]?.requestIds?.at(-1) || "");
      /** @type {Record<string, number>} */
      const held = {};
      /** @type {Record<string, number>} */
      const calls = {};
      let gap = false;
      for (let since = 0; run; ) {
        const page = await call(data, port, `/api/runs/${encodeURIComponent(run)}/events?since=${since}&limit=5000`);
        const events = page?.events || [];
        gap ||= !!page?.gap;
        for (const e of events) {
          if (e.type === "tool-start") calls[e.name] = (calls[e.name] || 0) + 1;
          else if (/^subagent-|^run-end$/.test(e.type)) held[e.type] = (held[e.type] || 0) + 1;
        }
        const last = Number(events[events.length - 1]?.n) || 0;
        if (events.length < 5000 || last <= since) break;
        since = last;
      }
      return { run, calls, held, ...(gap ? { gap } : {}) };
    };
    /** When the page read a run's log with its sub-agents' calls apart, by run: as it reads a turn it did not follow to
     *  its end, whatever its follow held let go of. @type {Map<string, number[]>} */
    const readApart = new Map();
    t.on("Network.requestWillBeSent", (p) => {
      const u = new URL(p.request.url);
      const run = /\/api\/runs\/([^/]+)\/events$/.exec(u.pathname)?.[1];
      if (run && u.searchParams.get("calls") === "apart") readApart.set(decodeURIComponent(run), [...(readApart.get(decodeURIComponent(run)) || []), Date.now()]);
    });
    /** @type {any[]} */
    const rounds = [];
    /** @type {Map<string, { count: number, bytes: number }> | null} */
    let first = null;
    /** @type {string[]} */
    const unstopped = [];
    if (HEAP) mkdirSync(HEAP, { recursive: true });
    // Each round starts from a short chat shown, as it ends.
    await open(asides[0]);
    for (let round = 1; round <= ROUNDS; round++) {
      const t0 = Date.now();
      await open(id, { empty: round === 1 });
      const going = (await sendHere(id, `CREW ${round}: build the parts beside me.`)).ended.then(
        () => ({ at: Date.now() }),
        (e) => ({ at: Date.now(), error: String(e?.message || e) }),
      );
      await sleep(15000);
      await open(seeded.long);
      for (let j = 0; j < 2; j++) await turn(seeded.long, `WIDE ${10 * round + j}: go on with the widgets' work.`);
      await toPlan();
      await sleep(3000);
      for (const aside of asides) {
        await open(aside);
        await sleep(1000);
      }
      await open(id);
      await sleep(5000);
      // The lead's turn ended, its builders with it: what its run holds is what the page that sent it aligned from its
      // reply — all of it where the page read the run no other way (`readApart`).
      const { at, ...ended } = await going;
      const held = await runHeld(id);
      const lead = { seconds: Math.round((at - t0) / 1000), ...ended, ...held, readApart: (readApart.get(held.run) || []).filter((w) => w >= t0).length };
      unstopped.push(...(await stopAgents(id)));
      await open(asides[0]);
      await sleep(2000);
      const kept = await keptOf(t);
      rounds.push({ round, seconds: Math.round((Date.now() - t0) / 1000), ...kept, lead });
      console.log(`    round ${round}: ${kept.heapMB} MB, ${kept.nodes} nodes (${kept.elements} in the document, most under ${kept.heaviest.slice(-2).join(" > ")}), ${kept.listeners} listeners`);
      console.log(`      the lead's turn: ${lead.seconds} s${lead.error ? ` (${lead.error})` : ""}, ${lead.calls.wait || 0} waits; its run holds ${lead.held["subagent-tool-start"] || 0} builders' calls (${lead.held["subagent-tool-end"] || 0} ended), ${lead.held["subagent-report"] || 0} reports${lead.held["run-end"] ? ", its end" : ", no end"}${lead.gap ? ", a gap" : ""}; ${lead.readApart ? `the page read it apart ${lead.readApart} times` : "the page held it from its reply alone"}`);
      if (!HEAP || (round !== 1 && round !== ROUNDS)) continue;
      const text = await snapshotOf(t);
      writeFileSync(join(HEAP, `day-${round}.heapsnapshot`), text);
      if (round === 1) first = kindsOf(text);
      else if (first) rounds[rounds.length - 1].grew = grewOf(first, kindsOf(text));
    }
    const [a, b] = [rounds[0], rounds[rounds.length - 1]];
    return { rounds, perRoundKB: rounds.length > 1 ? Math.round(((b.heapMB - a.heapMB) * 1024) / (rounds.length - 1)) : null, ...(HEAP ? { heap: HEAP } : {}), ...(unstopped.length ? { unstopped } : {}) };
  });
  await step("stream", async () => {
    await open(seeded.long);
    const before = await metricsOf(t);
    const start = await t.evaluate(`(window.__perf.startFrames(), document.querySelector(".composer .composer-input").focus(), performance.now())`);
    const first = 100000 + Math.floor(Math.random() * 800000);
    await t.send("Input.insertText", { text: `STREAM ${first}: explain how each pass works.` });
    await t.evaluate(`(document.querySelector(".composer button.send").click(), true)`);
    const has = (/** @type {number} */ n) => t.evaluate(`!![...document.querySelectorAll(".transcript section.turn")].at(-1)?.textContent.includes("Step ${n}:") || null`);
    try {
      await until(() => has(first), 30000, "the first streamed heading");
      const away = await open(seeded.small);
      // A streaming chat keeps changing. Return as soon as its first frame is ready.
      const back = await open(seeded.long, { quiet: 0 });
      const live = await call(data, port, `/api/sessions/${encodeURIComponent(seeded.long)}/live-state`);
      if (!live?.live) throw new Error("the answer ended before the return to the streaming chat");
      await until(() => has(first + 39), 30000, "the last streamed heading");
      await until(async () => !(await call(data, port, `/api/sessions/${encodeURIComponent(seeded.long)}/live-state`))?.live || null, 30000, "the stream's end");
      await sleep(500);
      const long = await t.evaluate(`window.__perf.longSince(${start})`);
      const work = workOf(before, await metricsOf(t));
      const gaps = await t.evaluate(`window.__perf.stopFrames()`);
      return { away, back, liveOnReturn: !!live?.live, long, work, frameGaps: spread(gaps) };
    } finally {
      await t.evaluate(`(window.__perf.stopFrames(), true)`);
    }
  });
  await step("earlier", async () => {
    await open(seeded.long);
    const before = await keptOf(t);
    const pages = [];
    for (;;) {
      const page = await t.evaluate(`(async () => {
        const button = document.querySelector(".transcript .load-earlier:not(.hidden)");
        if (!button) return null;
        const turns = () => document.querySelectorAll(".transcript section.turn").length;
        const from = turns();
        const start = performance.now();
        button.click();
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        return { from, frameMs: Math.round(performance.now() - start), to: turns() };
      })()`);
      if (!page) break;
      if (page.to <= page.from) throw new Error("Load earlier messages revealed no turns");
      pages.push(page);
    }
    await sleep(1500);
    const full = await keptOf(t);
    const away = await open(seeded.small);
    const shelved = await keptOf(t);
    const back = await open(seeded.long);
    return { before, pages, full, away, shelved, back, after: await keptOf(t) };
  });
  t.close();
  await quit(data, app);
  return r;
}

// ---- the run -----------------------------------------------------------------------------------------------------------------
const up = await fakeUpstream(brain);
// The calls it heard are kept by the helper; a seed of hundreds of turns would keep every request whole.
const forget = setInterval(() => up.reset(), 5000);
const base = mkdtempSync(join(tmpdir(), "filament-perf-"));
let failed = false;
try {
  const seedAt = FROM || KEEP || join(base, "seed");
  if (!FROM) {
    console.log(`seeding ${seedAt} (${TURNS} turns, ${CHATS} chats)…`);
    await seed(join(seedAt, "data"), join(seedAt, "root"), up.url);
  }
  const seeded = JSON.parse(readFileSync(join(seedAt, "data", "perf-seed.json"), "utf8"));
  const run = join(base, "run");
  copyTreeSync(join(seedAt, "data"), run, { links: "skip" });
  console.log(`measuring ${APP} over a copy of ${seedAt}…`);
  const readings = await measure(run, seeded);
  // Kept in a file, the readings are said by where they are: the lines before them say how the run went.
  if (OUT) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(readings, null, 2));
    console.log(`kept in ${OUT}`);
  } else console.log(JSON.stringify(readings, null, 2));
} catch (/** @type {any} */ e) {
  failed = true;
  console.log(`the drive failed: ${e?.stack || e}`);
} finally {
  clearInterval(forget);
  for (const pid of mine) endTree(pid);
  await up.close();
  await sleep(1000);
  await removeTree(base, { tries: 5, delayMs: 300 }).catch((e) => console.log(`left ${base}: ${e.message}`));
}
process.exit(failed ? 1 : 0);

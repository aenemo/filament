// @ts-check
// Serve a harness fixture in Chrome or Edge with a throwaway profile and real browser input.
import { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { removeDirs } from "./wait.js";

const UI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "ui");
const env = process.env;
/** A Chrome (or an Edge, a Chrome too) on this machine: `CHROME` where set, else where its installer puts it. */
const CHROME = [
  env.CHROME,
  ...(process.platform === "win32"
    ? [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [join(String(d), "Google", "Chrome", "Application", "chrome.exe"), join(String(d), "Microsoft", "Edge", "Application", "msedge.exe")])
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"]),
].find((p) => p && existsSync(p));

const TYPES = /** @type {Record<string, string>} */ ({ ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" });

export const chromeSkip = CHROME ? false : "no Chrome or Edge on this machine (CHROME names one)";

/** Call inside a suite. @param {string} html @param {string} ready */
export function chromePage(html, ready) {
  /** @type {import("node:http").Server} */
  let server;
  /** @type {import("node:child_process").ChildProcess} */
  let chrome;
  /** @type {WebSocket} */
  let ws;
  let profile = "";
  let sessionId = "";
  let seq = 0;
  /** @type {Map<number, { ok: (v: any) => void, no: (e: Error) => void }>} */
  const waiting = new Map();
  /** One DevTools command, its result. @param {string} method @param {object} [params] @returns {Promise<any>} */
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      const id = ++seq;
      waiting.set(id, { ok, no });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  /** An expression's value in the page. @param {string} expression */
  const page = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  /** A key pressed and let go, as the keyboard sends it. @param {string} key @param {{ shift?: boolean, ctrl?: boolean }} [mods] */
  const press = async (key, { shift = false, ctrl = false } = {}) => {
    const code = /** @type {Record<string, number>} */ ({ Enter: 13, Backspace: 8 })[key] ?? key.toUpperCase().charCodeAt(0);
    const k = { key, code: key.length > 1 ? key : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers: (shift ? 8 : 0) | (ctrl ? 2 : 0) };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...k });
    if (key === "Enter") await send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", ...k });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  };
  /** Words typed, as a keyboard's are. @param {string} text */
  const type = (text) => send("Input.insertText", { text });

  before(async () => {
    server = createServer((req, res) => {
      const path = new URL(String(req.url), "http://box").pathname;
      if (path === "/") return void res.writeHead(200, { "content-type": "text/html" }).end(html);
      const file = join(UI, path.slice("/ui/".length));
      if (path.startsWith("/ui/") && !path.includes("..") && existsSync(file)) return void res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }).end(readFileSync(file));
      res.writeHead(404).end();
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
    const origin = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
    profile = mkdtempSync(join(tmpdir(), "filament-ui-"));
    chrome = spawn(/** @type {string} */ (CHROME), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    const at = await new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`Chrome gave no DevTools address: ${said}`)), 30000);
      chrome.stderr?.on("data", (d) => {
        said += d;
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(said);
        if (m) (clearTimeout(timer), ok(m[1]));
      });
    });
    ws = new WebSocket(at);
    await new Promise((ok, no) => (ws.addEventListener("open", ok), ws.addEventListener("error", () => no(new Error("no DevTools connection")))));
    /** @type {string[]} */
    const errors = [];
    ws.addEventListener("message", (m) => {
      const d = JSON.parse(String(m.data));
      if (d.method === "Runtime.exceptionThrown") {
        const e = d.params.exceptionDetails;
        errors.push(e.exception?.description || e.text);
      }
      if (d.method === "Log.entryAdded" && d.params.entry.level === "error") errors.push(d.params.entry.url + " " + d.params.entry.text);
      const w = waiting.get(d.id);
      if (!w) return;
      waiting.delete(d.id);
      d.error ? w.no(new Error(d.error.message)) : w.ok(d.result);
    });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    sessionId = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Page.navigate", { url: `${origin}/` });
    for (let i = 0; i < 100 && !(await page(ready).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await page(ready), true, [ready, ...errors].join("\n"));
  });
  after(async () => {
    ws?.close();
    chrome?.kill();
    server?.close();
    if (chrome && chrome.exitCode === null) await new Promise((r) => (chrome.once("exit", r), setTimeout(r, 5000).unref()));
    // The throwaway profile, once Chrome lets go of it.
    if (profile) await removeDirs(profile);
  });

  return { page, press, type, send };
}

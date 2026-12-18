// @ts-check
// The reference MCP server (test/fixtures/mcp-reference-server.mjs) started for a test over one of its wires, and what
// it tapped: every message it sent and received, as it sent and received it (s6 g-client, g-asks).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scratchDir } from "./scratch.js";
import { NODE } from "./runtime.js";

const REF = fileURLToPath(new URL("../fixtures/mcp-reference-server.mjs", import.meta.url));
/** The token a signed-in reference server takes. */
export const REF_TOKEN = "reference-token";

/**
 * The reference server over `wire`, its spec named "ref", and what it tapped.
 * @param {import("node:test").TestContext} t @param {"stdio" | "http" | "sse"} wire
 * @param {{ auth?: boolean, typed?: boolean, get?: "refused" | "streams", noPush?: boolean }} [o]  `typed`: an SSE
 *   server's spec says so; else the client finds it by its POST's refusal. `get`: how a streamable HTTP server answers
 *   a GET, as some do. `noPush`: its capabilities say nothing it pushes
 * @returns {Promise<{ spec: import("../../src/adapters/tools/mcp-client.js").McpSpec & Record<string, any>, tap: () => any[] }>}
 */
export async function serve(t, wire, { auth = false, typed = true, get, noPush = false } = {}) {
  const tapFile = join(scratchDir("filament-mcp-ref-"), "tap.jsonl");
  const tap = () => (existsSync(tapFile) ? readFileSync(tapFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const more = noPush ? ["--no-push"] : [];
  if (wire === "stdio") return { spec: { name: "ref", command: NODE, args: [REF, ...more], env: { MCP_REF_TAP: tapFile } }, tap };
  const proc = spawn(NODE, [REF, `--${wire}`, "0", ...(auth ? ["--auth", REF_TOKEN] : []), ...(get ? ["--get", get] : []), ...more], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, MCP_REF_TAP: tapFile } });
  t.after(() => void proc.kill());
  const port = await new Promise((resolve, reject) => {
    let buf = "";
    proc.stdout?.on("data", (d) => {
      buf += d;
      const m = /listening (\d+)/.exec(buf);
      if (m) resolve(Number(m[1]));
    });
    proc.once("exit", () => reject(new Error("the reference server exited")));
  });
  const url = `http://127.0.0.1:${port}/${wire === "http" ? "mcp" : "sse"}`;
  return { spec: { name: "ref", url, ...(wire === "sse" && typed ? { type: "sse" } : {}) }, tap };
}

/** The server's answer to Filament's request `id`, as it sent it. @param {any[]} tap @param {number} id */
export const answerTo = (tap, id) => tap.find((e) => e.dir === "out" && e.msg?.id === id && e.msg.method === undefined)?.msg;
/** Filament's requests of `method`, as the server got them. @param {any[]} tap @param {string} method */
export const asked = (tap, method) => tap.filter((e) => e.dir === "in" && e.msg?.method === method && e.msg.id !== undefined).map((e) => e.msg);
/**
 * The server's own requests of `method`, each with Filament's answer to it as the server got it (null while none came).
 * @param {any[]} tap @param {string} method @returns {{ asked: any, answer: any }[]}
 */
export const theirs = (tap, method) =>
  tap
    .filter((e) => e.dir === "out" && e.msg?.method === method && e.msg.id !== undefined)
    .map((e) => ({ asked: e.msg, answer: tap.find((a) => a.dir === "in" && a.msg?.id === e.msg.id && a.msg.method === undefined)?.msg ?? null }));

// @ts-check
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatToResponse } from "../../src/core/wire/responses.js";
import { startApp, anthropicReply, openaiReply } from "./app.js";
import { countedUpstream } from "./counted-upstream.js";
import { removeDirs } from "./wait.js";

export const text = (words = "Done.") => ({ type: "text", text: words });
export const use = (id, name = "read", input = /** @type {Record<string, unknown>} */ ({ path: "a.txt" })) => ({ type: "tool_use", id, name, input });
export const reply = (blocks, stop = "end_turn") => anthropicReply("", { model: "brain-model", stop, blocks });

// Cache hints are transport metadata. A string and a single text block carry the same words.
export const plain = (message) => ({
  ...message,
  content: typeof message.content === "string" ? [text(message.content)] : message.content.map(({ cache_control: _, ...block }) => block),
});
const unmarked = ({ cache_control: _, ...block }) => block;
const signature = ({ tools = [], system, messages }, at = messages.length) =>
  createHash("sha256").update(JSON.stringify([tools.map(unmarked), typeof system === "string" ? [text(system)] : (system || []).map(unmarked), messages.slice(0, at).map(plain)])).digest("hex");
export const signed = (body, ...blocks) =>
  reply([{ type: "thinking", thinking: "one", signature: signature(body) }, ...blocks], blocks.some(b => b.type === "tool_use") ? "tool_use" : "end_turn");
export const invalidAt = body =>
  body.messages.findIndex((m, i) => m.role === "assistant" && Array.isArray(m.content) && m.content.some(b => b.type === "thinking" && b.signature !== signature(body, i)));

/** Tool calls in the format of a translated request. @param {any} body @param {any[]} blocks @param {any} [usage] */
export function callsOn(body, blocks, usage) {
  const toolCalls = blocks.map(b => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input) } }));
  const chat = openaiReply("", { model: body.model, finish: "tool_calls", toolCalls, ...(usage && { usage }) });
  return body.input ? { json: chatToResponse(chat.json, body, { id: "resp_test", created: 1700000000 }) } : chat;
}

/** A real session with a local scripted provider. Only calls with tools are rounds of the loop or a fork of it; one
 * without (a title's, a summary written in one call) is `untooled`'s, else a title.
 * @param {{ answer?: (body: any, n: number, headers: any) => any, untooled?: (body: any) => any, translated?: (body: any, n: number) => any, configure?: (cfg: any) => void, settings?: any, model?: string, strict?: boolean }} opts
 * @param {(chat: { rounds: any[], replies: any[], app: Awaited<ReturnType<typeof startApp>>, root: string, archive: any, send: (content: any, extra?: any) => Promise<any>, id: string, api: string, restart: (opts?: { drainMs?: number }) => Promise<void> }) => Promise<void>} run
 */
export async function wireChat({ answer = body => signed(body, text()), untooled, translated, configure, settings, model = "brain-model", strict = false }, run) {
  const root = mkdtempSync(join(tmpdir(), "filament-wire-"));
  writeFileSync(join(root, "a.txt"), "alpha");
  /** @type {any[]} */
  const rounds = [];
  /** @type {any[]} */
  const replies = [];
  /** @type {{ attempt: number, at: number }[]} */
  const invalid = [];
  const up = await countedUpstream(async call => {
    if (call.kind !== "anthropic") {
      if (["openai", "responses"].includes(call.kind) && call.body?.tools?.length) {
        const n = rounds.push(call.body);
        return translated?.(call.body, n);
      }
      return;
    }
    if (!call.body?.tools?.length) return untooled?.(call.body) || reply([text("A title")]);
    if (strict) {
      const at = invalidAt(call.body);
      if (at >= 0) {
        invalid.push({ attempt: rounds.length + 1, at });
        return { status: 400, json: { type: "error", error: { type: "invalid_request_error",
          message: "messages." + at + ".content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
        } } };
      }
    }
    const n = rounds.push(call.body);
    const response = await answer(call.body, n, call.headers);
    replies[n - 1] = response?.json?.content;
    return response;
  });
  /** @param {string} [dataDir] */
  const start = (dataDir = undefined) => startApp({
    keep: true, dataDir, memory: true,
    configure: cfg => {
      cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "test", enabled: true, pricing: { [model]: { input: 1, output: 1, contextTokens: 200_000 } } }];
      cfg.routes = [{ match: model === "brain-model" ? "brain-*" : model, upstream: "m", upstreamModel: "{model}", enabled: true }];
      cfg.memory.autopilot = { enabled: true, mode: "conservative", briefingTokens: 1200, turnTokens: 300, minScore: 0.2, tools: true };
      cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
      configure?.(cfg);
    },
  });
  /** @type {string | undefined} */
  let dataDir;
  try {
    let app = await start();
    dataDir = app.dataDir;
    const post = async (path, body) => {
      const response = await app.api(path, { method: "POST", body });
      assert.equal(response.status, 200, response.ok ? undefined : await response.text());
      return response.json();
    };
    const { id } = await post("/api/sessions", { cwd: root, model: settings?.model?.name || "agent/" + model, preset: "plain", settings: { loop: { permissions: "auto" }, model: { thinking: { keepInHistory: true } }, ...settings } });
    const api = "/api/sessions/" + id;
    const send = async (content, extra = {}) => {
      const before = rounds.length;
      await post(api + "/turns", { stream: false, content, ...extra });
      assert.ok(rounds.length > before, "the request reached the provider");
      return rounds.at(-1);
    };
    let checked = 0;
    const verify = () => {
      if (!strict) return;
      assert.deepEqual(invalid, [], "the first attempt must pass signature checks");
      const sent = ticks({ app });
      const forks = app.app.usage.records.filter(r => r.forkFor);
      const checks = sent.flatMap(r => r.promptChecks || []);
      assert.equal(checks.length + forks.length, rounds.length - checked, "every attempt accounted for");
      checked = rounds.length;
      for (const r of sent) {
        assert.ok(!r.promptCheckFailed && r.promptChecks?.length, "a request went unchecked");
        for (const check of r.promptChecks)
          assert.equal(check.unexplained, 0, JSON.stringify({ at: check.changes.filter(c => !c.event).map(c => c.at), draft: check.draftMismatch?.at }));
      }
    };
    /** @param {{ drainMs?: number }} [opts] */
    const restart = async (opts) => {
      verify();
      await app.stop(opts);
      app = await start(app.dataDir);
    };
    try {
      await run({ rounds, replies, get app() { return app; }, get archive() { return app.app.memory.archive; }, root, id, api, send, restart });
      verify();
    } finally {
      await app.stop();
    }
  } finally {
    await up.close();
    await removeDirs(dataDir, root);
  }
}

// Before request fingerprints the archive kept just the worker's conversation.
export async function upgradeWorker(chat, chainId, workerId) {
  const threads = chat.archive.getChain(chainId).meta.subagentThreads;
  const kept = threads.find(t => t.id === workerId);
  assert.ok(kept.convoHash && kept.lastPromptHash && kept.promptAccepted);
  delete kept.lastPromptHash;
  delete kept.promptAccepted;
  chat.archive.mergeMeta(chainId, { subagentThreads: threads });
  await chat.restart();
}

/** Each internal request record, including failed attempts. @param {{app: any}} chat */
export const ticks = chat => chat.app.app.usage.records.filter(r => r.agentOf && !r.forkFor);

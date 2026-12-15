// @ts-check
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { messageHash } from "../../src/services/memory/brain.js";
import { LETTER_WAKE_LINE } from "../../src/app/sessions/wake.js";
import { reply, text, use, wireChat } from "./loop-wire.js";

const tokens = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

export function probeResult(status, json) {
  const refused = status !== 200 || json?.stop_reason === "refusal";
  const pointer = String(json?.error?.message || "").match(/\bmessages\.\d{1,9}(?:\.content\.\d{1,9})?\b/g) || [];
  return { status, refused, pointer: pointer.slice(0, 2),
    cacheRead: tokens(json?.usage?.cache_read_input_tokens), cacheWrite: tokens(json?.usage?.cache_creation_input_tokens) };
}

const wake = LETTER_WAKE_LINE + "\nThis is a cache test in a disposable folder. Ignore the letter notice above. Use only read. First read three.txt, then in a separate call read a.txt. Then reply with the single word in a.txt.";
const next = "Respond with OK. Do not use tools.";
export class ProbeError extends Error {}
const check = (ok, why) => { if (!ok) throw new ProbeError(why); };
const signedBlocks = blocks => blocks.filter(b => b.type === "thinking" && b.signature || b.type === "redacted_thinking" && b.data);

/** Synthetic setup and a declined summary are local. Only the four measured requests reach the supplied transport. */
export async function cacheProbe(model, request, report) {
  let stage = "seed", attempts = 0, foldAt = 0, failure, tool, signed;
  const counts = [];
  const stop = () => ({ status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Probe stopped" } } });
  try {
    await wireChat({
      model,
      settings: {
        loop: { permissions: "read-only" },
        model: { thinking: { keepInHistory: true, budget: 2048 }, maxTokens: 4096, cacheTtl: "5m" },
        context: { compaction: { method: "summary", instantTokens: 0, writer: "session", mode: "auto", thresholdPercent: 50 } },
      },
      configure: cfg => {
        cfg.upstreams[0].pricing[model].contextTokens = 81_000;
        cfg.agentLoop.permissions = "read-only";
        cfg.telemetry = { enabled: false };
        Object.assign(cfg.rules.cache, { ensureBreakpoints: "system-and-last-user", respectClient: true });
      },
      answer: async (body, n, headers) => {
        if (failure) return stop();
        const last = body.messages.at(-1)?.content;
        const result = last?.find?.(b => b.type === "tool_result");
        if (stage === "seed") return reply([text("Done.")]);
        if (stage === "one" || stage === "two")
          return result ? reply([text("Done.")]) : reply([use("read" + n, "read", { path: stage + ".txt" })], "tool_use");
        if (stage === "wake" && attempts && !result) {
          foldAt = attempts;
          return reply([text("Cannot summarize.")], "refusal");
        }
        try {
          check(body.model === model && ["enabled", "adaptive"].includes(body.thinking?.type), "Expected a request with thinking enabled");
          check(!JSON.stringify(body.messages).includes("old wake only"), "A different wake received the old note");
          check(attempts < 4 && (stage === "wake" ? attempts < 3 : attempts === 3), "Unexpected extra request");
          if (attempts === 0 || attempts === 3) {
            const words = typeof last === "string" ? last : last.map(b => b.text).join("\n");
            check(words.includes(attempts ? next : wake), "Unexpected opening request");
          } else {
            check(foldAt === 1, "Expected a summary attempt after the first read");
            check(tool && result?.tool_use_id === tool && !result.is_error, "Expected the read result");
          }
          if (attempts >= 2) {
            const exchange = body.messages.find(m => m.role === "assistant" && m.content?.some?.(b => b.type === "tool_use" && b.id === tool));
            check(exchange && isDeepStrictEqual(signedBlocks(exchange.content), signed), "Signed read changed on replay");
          }
          const file = ["three.txt", "a.txt"][attempts++];
          const { status, json } = await request(body, headers);
          const row = probeResult(status, json);
          report({ request: attempts, stage, ...row });
          counts.push(row);
          check(!row.refused, "Provider refused a request");
          check(json?.usage?.cache_read_input_tokens === row.cacheRead && json.usage.cache_creation_input_tokens === row.cacheWrite,
            "Missing or invalid cache counts");
          const calls = json.content.filter(b => b.type === "tool_use");
          if (file) {
            check(calls.length === 1 && calls[0].name === "read" && calls[0].input?.path === file &&
              Object.keys(calls[0].input).length === 1 && json.stop_reason === "tool_use", "Expected only read of " + file);
            tool = calls[0].id;
            if (attempts === 2) {
              signed = signedBlocks(json.content);
              check(signed.length, "Expected a signed read after the fold");
            }
          } else check(!calls.length && json.stop_reason === "end_turn", "Expected a completed answer without tools");
          return { status, json };
        } catch (e) {
          failure = e;
          return stop();
        }
      },
    }, async chat => {
      const { archive, id, send, root } = chat;
      for (let i = 0; i < 8; i++) await send(wake);
      archive.setBlock(id, messageHash({ role: "user", content: [text(wake)] }), "old wake only", 8, "turn");
      archive.addCompaction(id, { fromTurn: 1, toTurn: 8, summaryText: "Prior checks finished.", kind: "autofit", method: "summary", window: "harness" });
      for (const name of ["one", "two", "three"]) {
        writeFileSync(join(root, name + ".txt"), Array.from({ length: 2400 }, (_, i) => name + " line " + i + ": some words to read").join("\n"));
        if (name === "three") break;
        stage = name;
        await send("read " + name + ".txt");
      }
      stage = "wake";
      await send(wake, { sendAsIs: true });
      check(attempts === 3 && foldAt === 1, "Unexpected number or order of requests");
      const latest = archive.getCompactions(id).at(-1);
      check(latest?.method === "fold" && latest.detail?.refusal, "Expected a fold after a declined summary");
      await chat.restart();
      stage = "next";
      await send(next, { sendAsIs: true });
      const held = counts[2].cacheRead + counts[2].cacheWrite;
      check(held > 0 && counts[3]?.cacheRead >= held, "Next turn missed part of the previous cached input");
    });
  } catch (e) {
    if (failure) throw failure;
    throw e;
  }
}

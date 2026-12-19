// @ts-check
// A provider whose count of what it is sent is known (the P0 replay of the end-of-turn size cards): its words weigh
// `density` times Filament's own estimate of the Chat-shape request they stand for, on the Responses wire as on Chat
// Completions. What calibration, a turn's receipt and the next message's weight should come to is then a figure a test
// can state, never one copied from a run.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { estimateBodyTokens } from "../../src/core/tokens.js";
import { chatToResponse, responsesToChat } from "../../src/core/wire/responses.js";
import { ESTIMATOR } from "../../src/services/token-calib.js";
import { openaiReply } from "./app.js";

/** The Chat Completions request a body stands for: itself, or a Responses body read back. @param {any} body */
export const chatOf = (body) => (Array.isArray(body?.input) ? responsesToChat(body).chat : body);

/** What a provider of this density counts for a request it was sent. @param {any} body @param {number} density */
export const providerCount = (body, density) => Math.round(density * estimateBodyTokens(chatOf(body), "request"));

/** The tool results a request carries, on either wire. @param {any} body */
export const resultsIn = (body) =>
  Array.isArray(body?.input)
    ? body.input.filter((/** @type {any} */ i) => i?.type === "function_call_output").length
    : (body?.messages || []).filter((/** @type {any} */ m) => m?.role === "tool").length;

/** Whether a request is a round of the loop (it carries tools) rather than a title's or a summary's. @param {any} body */
export const isRound = (body) => (body?.tools || []).length > 0;

let calls = 0;

/**
 * The provider's answer, in the wire the request came on: `read` asks for a file, else `text` is the reply. Its usage
 * is the provider's count of the request.
 * @param {any} body @param {{ density: number, read?: string | null, text?: string, output?: number }} o
 */
export function answer(body, { density, read = null, text = "Done.", output = 12 }) {
  const usage = { prompt_tokens: providerCount(body, density), completion_tokens: output, total_tokens: 0 };
  const toolCalls = read ? [{ id: `call_${++calls}`, type: "function", function: { name: "read", arguments: JSON.stringify({ path: read }) } }] : null;
  const chat = openaiReply(read ? "" : text, { model: body.model, usage, ...(toolCalls ? { finish: "tool_calls", toolCalls } : {}) });
  return Array.isArray(body?.input) ? { json: chatToResponse(chat.json, body, { id: `resp_${++calls}`, created: 1700000000 }) } : chat;
}

/**
 * Calibration as an earlier run left it in a data folder (services/token-calib.js reads it as the app starts): learned
 * by this version's estimator, or `before` it read OpenAI Responses bodies whole.
 * @param {string} dataDir @param {Record<string, { f: number, n: number }>} rows  `upstream::model` keys
 * @param {{ before?: boolean }} [o]
 */
export function seedCalibration(dataDir, rows, { before = false } = {}) {
  const at = Date.now();
  writeFileSync(join(dataDir, "token-calib.json"), JSON.stringify(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, { ...v, at, ...(before ? {} : { v: ESTIMATOR }) }]))));
}

// @ts-check
// Which chat a request belongs to: the client's own id when it sends one, otherwise a fingerprint of the first message;
// the key also carries the upstream and the working directory, so one chat aimed at two agents is two conversations.
import { createHash } from "node:crypto";

// Conversation identity: a client-provided id when there is one (a client may send `x-session-id` per chat, OpenCode
// `x-opencode-session`, anything can send `x-filament-conversation`), otherwise a fingerprint of the first message.
/**
 * @param {string} upstreamId @param {string} cwd @param {readonly { role: string, text?: string }[]} flat
 * @param {string | null} [clientId]
 */
export function conversationKey(upstreamId, cwd, flat, clientId = null) {
  if (clientId)
    return createHash("sha1").update(`${upstreamId}\n${cwd}\nid:${clientId}`).digest("hex").slice(0, 16);
  const firstUser = flat.find((m) => m.role === "user")?.text || "";
  // A first message that reads like an id must not select a named conversation. Keep all other keys stable.
  const key = firstUser.startsWith("id:") ? JSON.stringify([upstreamId, cwd, firstUser.slice(0, 2000)]) : `${upstreamId}\n${cwd}\n${firstUser.slice(0, 2000)}`;
  return createHash("sha1")
    .update(key)
    .digest("hex")
    .slice(0, 16);
}
export const CONVERSATION_HEADERS = [
  "x-filament-conversation",
  "x-session-id",
  "x-opencode-session",
  "x-conversation-id",
  "x-thread-id",
];
export function clientConversationId(headers) {
  for (const h of CONVERSATION_HEADERS) if (headers?.[h]) return String(headers[h]).slice(0, 200);
  return null;
}
// A request of Filament's own continuing an archive chain by its id (the harness's sessions, any archived session opened
// from it; their ticks and sub-agents): a house-only header (services/house.js). Not a conversation id: memory resolves
// it to the chain's stored key, and an unknown id is ignored (HarnessV2 D5).
export const CHAIN_HEADER = "x-filament-chain";
/** @param {Record<string, any> | null | undefined} headers */
export function chainRefOf(headers) {
  return String(headers?.[CHAIN_HEADER] || "").trim();
}
// The session one of Filament's own loops names on its model calls: the chat's (its chain, or the client's
// conversation) or, for a sub-agent, the sub-agent's own, so a team's workers and its lead are each a session of their
// own. A house-only header (services/house.js): a client's conversation is its own.
export const SESSION_HEADER = "x-filament-loop-session";
/**
 * The session a request belongs to, as a provider that routes and caches by it is told (OpenCode Go's
 * `x-opencode-session`, issue #2): the client's own id for that provider as it sent it; else, hashed, the most specific
 * session the request names — a sub-agent's or a chat's (`SESSION_HEADER`), the chain, the client's conversation,
 * Claude Code's and Codex's session ids; else a fingerprint of its first user message. The same chat gives the same id
 * on every call and after a restart; a sub-agent's differs from its chat's. `from` says which it took.
 * @param {Record<string, any> | null | undefined} headers  lower-cased names
 * @param {any} body  the client's request body (`messages`, or a Responses body's `input`)
 * @param {string} [own]  the provider's own header, passed on as the client sent it
 * @returns {{ id: string, from: string }}
 */
export function upstreamSessionOf(headers, body, own = "") {
  const theirs = own ? String(headers?.[own] || "").trim() : "";
  if (theirs) return { id: theirs.slice(0, 200), from: "the client's own" };
  /** @type {[string, string][]} */
  const named = [
    [SESSION_HEADER, "Filament's session"],
    [CHAIN_HEADER, "the chain"],
    ...CONVERSATION_HEADERS.map((h) => /** @type {[string, string]} */ ([h, "the client's conversation"])),
    ["x-claude-code-session-id", "Claude Code's session"],
    ["session_id", "Codex's session"],
  ];
  for (const [h, from] of named) {
    const v = String(headers?.[h] || "").trim();
    if (v) return { id: sessionUuid(`${h}\n${v}`), from };
  }
  const list = Array.isArray(body?.messages) ? body.messages : Array.isArray(body?.input) ? body.input : [];
  const first = typeof body?.input === "string" ? body.input : wordsOf(list.find((m) => m?.role === "user")?.content);
  return { id: sessionUuid(`first:${first.slice(0, 4000)}`), from: "its first message" };
}
/**
 * A message's words as the client wrote them: its text, block by block, without memory's blocks — which Filament puts
 * in the newest message, the first on a chat's first call alone — or a cache mark a client moves from call to call.
 * @param {unknown} content
 */
function wordsOf(content) {
  const parts = typeof content === "string" ? [content] : Array.isArray(content) ? content.map((b) => (typeof b?.text === "string" ? b.text : "")) : [];
  return parts.join("\n").replace(/<filament-memory\b[\s\S]*?<\/filament-memory>/g, "").trim();
}
/** A stable id in a UUID's shape, from what names the session. @param {string} what */
function sessionUuid(what) {
  const h = createHash("sha256").update(`filament-session\n${what}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/**
 * A client's word that Filament adds nothing of its own to its request (proxy-twice, FabeleHelper's of 11-11): a coding
 * agent Filament launched, whose model calls come back through Filament's door where the person's own settings point
 * it there. Its turn has Filament's memory, context and tools already; a second pass would add them again — a reminder
 * said twice, memory's tools offered twice. The request is still routed and recorded. A client-facing control, as
 * `x-filament-memory` is: any client may send it, and it names no chain.
 */
export const ADDS_HEADER = "x-filament-adds";
/** The header's line as a client sends it (ANTHROPIC_CUSTOM_HEADERS' `Name: value`). */
export const ADDS_NOTHING_LINE = `${ADDS_HEADER}: none`;
/** Whether the request asked Filament to add nothing. @param {Record<string, any> | null | undefined} headers  lower-cased names */
export const addsNothing = (headers) => String(headers?.[ADDS_HEADER] || "").trim().toLowerCase() === "none";
/**
 * The session a request's background shells belong to (HarnessV3-FixRound decision 20): the chain it names (Filament's
 * own header, else the chain memory found for it, which is the chain a sub-agent it launches rides), else the client's
 * conversation id; "" for a request that names none, so those share one anonymous session as they always shared.
 * @param {Record<string, any> | null | undefined} headers @param {string | null | undefined} chain
 */
export function shellSessionOf(headers, chain) {
  return chainRefOf(headers) || String(chain || "") || clientConversationId(headers) || "";
}

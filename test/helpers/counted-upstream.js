// @ts-check
import { estimateBodyTokens } from "../../src/core/tokens.js";
import { defaultReply, fakeUpstream } from "./app.js";

/** A scripted provider whose usage follows the actual prompt and reply.
 * @param {Parameters<typeof fakeUpstream>[0]} [script] */
export function countedUpstream(script) {
  return fakeUpstream(async call => {
    const reply = await script?.(call) || defaultReply(call);
    if (call.kind !== "anthropic" || !("json" in reply)) return reply;
    const message = reply.json;
    if (message?.usage && message.content) {
      const { cache_read_input_tokens = 0, cache_creation_input_tokens = 0 } = message.usage;
      const input = estimateBodyTokens(call.body, "request") - cache_read_input_tokens - cache_creation_input_tokens;
      const output = estimateBodyTokens({ messages: [{ role: "assistant", content: message.content }] });
      return { ...reply, json: { ...message, usage: { ...message.usage, input_tokens: Math.max(0, input), output_tokens: output } } };
    }
    return reply;
  });
}

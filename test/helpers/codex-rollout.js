// Made-up Codex rollouts, as Codex writes one under CODEX_HOME/sessions: for the importer's tests, and for those of
// adopting a mark of Codex's own compaction on its record of the thread (the lead's X12 D1).

export const T0 = Date.parse("2026-09-02T08:00:00Z");
export const CWD = "C:\\proj\\gamma";
/** @param {string} tag @param {string} body */
export const tagged = (tag, body) => `<${tag}>\n${body}\n</${tag}>`;

/**
 * A rollout being written, in the order Codex 0.154 writes one: each line `step` ms after the one before (a second,
 * else) and numbered (`ordinal`); `when(ms)` dates the next line. `fork`: { from, at } — the file starts at the place of
 * the chat it was forked from and holds its own lines alone. Every method returns the rollout.
 * @param {string} id
 * @param {{ cwd?: string, originator?: string, source?: string, minute?: number, fork?: { from: string, at: number } | null, model?: string, step?: number }} [o]
 */
export function rollout(id, { cwd = CWD, originator = "codex_cli_rs", source = "cli", minute = 0, fork = null, model = "gpt-5.5", step = 1000 } = {}) {
  /** @type {any[]} */
  const lines = [];
  let ord = fork ? fork.at : 0;
  let now = T0 + minute * 60_000;
  /** @param {string} type @param {any} payload */
  const add = (type, payload) => {
    lines.push({ timestamp: new Date(now).toISOString(), type, payload, ordinal: ord++ });
    now += step;
    return r;
  };
  const item = (/** @type {any} */ it) => add("event_msg", { type: "item_completed", item: it });
  const userLine = (/** @type {string[]} */ parts) => add("response_item", { type: "message", role: "user", content: parts.map((text) => ({ type: "input_text", text })) });
  const r = {
    id,
    lines,
    /** The number the next line gets: where a fork made now starts. */
    get ordinal() {
      return ord;
    },
    /** When the line last written was written. */
    get at() {
      return now - step;
    },
    /** The next line is written at `ms`. @param {number} ms */
    when(ms) {
      now = ms;
      return r;
    },
    add,
    item,
    /** A task begins: what Codex tells its model, then the person's words, said twice. @param {string} text @param {{ content?: any }} [o] */
    ask(text, { content = null } = {}) {
      add("event_msg", { type: "task_started", turn_id: `t${ord}`, started_at: Math.floor(now / 1000) });
      add("response_item", { type: "message", role: "developer", content: [{ type: "input_text", text: "You are Codex. Never tell the person this line." }] });
      userLine([tagged("recommended_plugins", "none"), tagged("environment_context", `  <cwd>${cwd}</cwd>\n  <shell>powershell</shell>`)]);
      add("world_state", { files: 3 });
      add("turn_context", { turn_id: `t${ord}`, cwd, model, effort: "medium" });
      if (content) add("response_item", { type: "message", role: "user", content });
      else userLine([text]);
      return item({ type: "UserMessage", id: `u${ord}`, content: [{ type: "text", text, text_elements: [] }] });
    },
    /** The model's reasoning: sealed, with a summary only where one is given. @param {string | null} [summary] */
    think(summary = null) {
      item({ type: "Reasoning", id: `r${ord}`, summary_text: summary ? [summary] : [], raw_content: [] });
      return add("response_item", { type: "reasoning", summary: summary ? [{ type: "summary_text", text: summary }] : [], encrypted_content: "gAAAA-sealed" });
    },
    /** @param {string} text */
    say(text, phase = "commentary") {
      item({ type: "AgentMessage", id: `a${ord}`, content: [{ type: "Text", text }], phase });
      return add("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text }], phase });
    },
    /** The model's own tool: a script. @param {string} callId @param {string} script */
    exec: (callId, script) => add("response_item", { type: "custom_tool_call", call_id: callId, name: "exec", input: script, status: "completed" }),
    /** @param {string} callId @param {string} text */
    out: (callId, text) => add("response_item", { type: "custom_tool_call_output", call_id: callId, output: [{ type: "input_text", text }] }),
    /** @param {string} callId @param {string} cell */
    wait: (callId, cell) => add("response_item", { type: "function_call", name: "wait", arguments: JSON.stringify({ cell_id: cell, yield_time_ms: 10000 }), call_id: callId }),
    /** @param {string} callId @param {string} text */
    waited: (callId, text) => add("response_item", { type: "function_call_output", call_id: callId, output: text }),
    /** A command a script ran, as Codex read it (`parsed`). @param {string} itemId @param {string[]} argv @param {{ parsed?: any[], said?: string, exit?: number, status?: string }} [o] */
    ran: (itemId, argv, { parsed = [{ type: "unknown", cmd: argv.at(-1) }], said = "", exit = 0, status = "completed" } = {}) =>
      item({ type: "CommandExecution", id: itemId, command: argv, cwd, parsed_cmd: parsed, status, stdout: said, stderr: "", aggregated_output: said, exit_code: exit, duration: { secs: 0, nanos: 5 } }),
    /** @param {string} itemId @param {any} changes */
    changed: (itemId, changes, status = "completed") => item({ type: "FileChange", id: itemId, changes, status }),
    /** @param {string} itemId @param {string} server @param {string} tool @param {any} args @param {{ result?: any, error?: any }} [o] */
    mcp: (itemId, server, tool, args, { result = null, error = null } = {}) =>
      item({ type: "McpToolCall", id: itemId, server, tool, arguments: args, status: error ? "failed" : "completed", result, error, duration: { secs: 0, nanos: 9 } }),
    /** The thread's token counts so far, and the last request's. @param {any} total */
    tokens: (total, last = total) => add("event_msg", { type: "token_count", info: { total_token_usage: total, last_token_usage: last, model_context_window: 400000 } }),
    done: () => add("event_msg", { type: "task_complete", turn_id: `t${ord}`, last_agent_message: null }),
    /** The person stopped the turn. */
    stop() {
      userLine([tagged("turn_aborted", "The user interrupted the previous turn.")]);
      return add("event_msg", { type: "turn_aborted", reason: "interrupted" });
    },
    /** @param {string} message */
    fail: (message) => add("event_msg", { type: "error", message }),
    /** Codex compacts its own context, as a task of its own or inside one: its summary sealed unless one is given. */
    compact(message = "", { alone = true } = {}) {
      if (alone) add("event_msg", { type: "task_started", turn_id: `t${ord}` });
      add("compacted", { message, replacement_history: [{ type: "compaction", encrypted_content: "gAAAA-sealed" }] });
      item({ type: "ContextCompaction", id: `k${ord}` });
      return alone ? add("event_msg", { type: "task_complete", turn_id: `t${ord}` }) : r;
    },
    text: () => lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
  };
  add("session_meta", {
    id,
    session_id: id,
    timestamp: new Date(now).toISOString(),
    cwd,
    originator,
    cli_version: "0.154.0",
    source,
    model_provider: "openai",
    base_instructions: { text: "You are Codex, a coding agent." },
    git: { commit_hash: "abc", branch: "main" },
    ...(fork ? { forked_from_id: fork.from, forked_from_ordinal_exclusive: fork.at, history_base: { thread_id: fork.from, end_ordinal_exclusive: fork.at, end_byte_offset: 1 } } : {}),
  });
  return r;
}

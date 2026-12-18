// @ts-check
// The person's words queued at the agent while its turn runs (HarnessV3-FailurePoints §7.2), as Claude Code takes what
// is typed while it works: each is a plain `session/prompt` of the turn's session, which Claude Code folds into its
// running turn between tool rounds, or runs next when the turn ends first. Nothing is aborted.

/**
 * The text of a user message's content: a string, or its text blocks.
 * @param {any} content
 */
const textOf = (content) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter((b) => b?.type === "text")
          .map((b) => String(b.text || ""))
          .join("")
      : "";

/** How many pictures a user message's content holds. @param {any} content */
const picturesOf = (content) => (Array.isArray(content) ? content.filter((b) => b?.type === "image").length : 0);

/**
 * The words of one of the agent's raw messages where it is the echo of a prompt (Claude's raw user message of its own
 * thread: never a tool's result, which holds no words of the person's), and how many pictures it holds where it holds
 * no words; null for any other message.
 * @param {any} message @returns {{ text: string, pictures: number } | null}
 */
export function echoOf(message) {
  if (message?.type !== "user" || message.parent_tool_use_id) return null;
  const text = textOf(message.message?.content).trim();
  const pictures = text ? 0 : picturesOf(message.message?.content);
  return text || pictures ? { text, pictures } : null;
}

/**
 * The prompts a turn queues at the agent while it works, where the agent declares prompt queueing and Filament reads its
 * raw messages (Claude's adapter). Claude's echo of the words (its raw user message) is when it took them: into its
 * running work (`true`), or after the cycle the turn was in had ended (`"after"`): a result came since the last prompt
 * it took. One answered with no echo was never taken (`false`): a stop dropped it from Claude Code's queue, or the agent
 * refused it. The turn reads on until every prompt it queued is answered (`drained`); words sent after that are handed
 * back at once. The pictures the words carry go in the same prompt (HarnessV4_Tasks C22); pictures with no words are
 * known at their echo by how many there are. The echo's `uuid` is the prompt's, which a result names where it answered
 * the prompt (`carries`). Words taken have run once a result follows their echo (`ran`): the cycle that took them is
 * over, whose answer to their prompt comes after it.
 * @param {(text: string, images?: import("./prompt.js").SteerImage[]) => Promise<any>} prompt  sends one prompt of the
 *   turn's session; resolves with its answer
 */
export function createQueued(prompt) {
  /**
   * `read`: the turn read its answer already (`cutAnswer`), which `drained` reads no more.
   * @type {{ text: string, pictures: number, took: boolean | "after", uuid: string, done: boolean, ran: boolean, read: boolean, settle: (took: boolean | "after") => void, answer: Promise<any> }[]}
   */
  const queued = [];
  /** A cycle of the agent's ended (its result) since it last took a prompt: words it takes now run after it. */
  let ended = false;
  let closed = false;
  /** How many of the prompts queued, in order, `cutAnswer` has read the answers of. */
  let cutRead = 0;
  /** How many of them came before the newest one the turn went on from: their answers came before its. */
  let passed = 0;
  return {
    /** @param {string} text @param {import("./prompt.js").SteerImage[]} [images] @returns {Promise<boolean | "after">} */
    send(text, images = []) {
      if (closed) return Promise.resolve(false);
      /** @type {(took: boolean | "after") => void} */
      let settle = () => {};
      const took = new Promise((resolve) => (settle = resolve));
      const answer = prompt(text, images);
      const q = { text: String(text).trim(), pictures: images.length, took: /** @type {boolean | "after"} */ (false), uuid: "", done: false, ran: false, read: false, settle, answer };
      const over = () => {
        q.done = true;
        if (!q.took) settle(false);
      };
      answer.then(over, over);
      queued.push(q);
      return took;
    },
    /**
     * One of the agent's raw messages, read in the order it sent them: a cycle's result, or a prompt's echo — of words
     * this turn queued, taken now. → the words taken, and whether after a cycle ended; null for none.
     * @param {any} message
     * @returns {{ text: string, after: boolean } | null}
     */
    heard(message) {
      if (message?.type === "result") {
        ended = true;
        for (const q of queued) if (q.took) q.ran = true;
      }
      const echo = echoOf(message);
      if (!echo) return null;
      const { text: said, pictures } = echo;
      const q = queued.find((x) => !x.took && !x.done && x.text === said && (said || x.pictures === pictures));
      // A prompt's echo starts a cycle, or joins the running one: words taken after it are taken into it.
      const after = ended;
      ended = false;
      if (!q) return null;
      q.took = after ? "after" : true;
      q.uuid = typeof message.uuid === "string" ? message.uuid : "";
      q.settle(q.took);
      return { text: q.text, after };
    },
    /**
     * Whether one of the agent's results answers words this turn queued, still waiting for their answer: a cycle Claude
     * began by itself (its answer to a background task) took them in, and its result names them (`user_message_uuids`,
     * an older Claude Code's `user_message_uuid`) — Claude's adapter then counts what the cycle spent in their answer.
     * @param {any} message
     */
    carries(message) {
      const named = Array.isArray(message?.user_message_uuids) ? message.user_message_uuids : typeof message?.user_message_uuid === "string" ? [message.user_message_uuid] : [];
      return queued.some((q) => q.took && !q.done && q.uuid && named.includes(q.uuid));
    },
    /**
     * Whether words this turn queued still wait for the cycle that runs them — not taken yet, or taken by a cycle whose
     * result has not come: the turn reads on until none does. Known as the agent's messages are read, never later: an
     * answer settles only once the read that brought it is over.
     */
    waiting() {
      return queued.some((q) => !q.done && !q.ran);
    },
    /**
     * Whether words this turn queued wait for the agent to take them in: not taken, not answered. A cancel would drop
     * them from Claude's queue, answered cancelled (claude-agent-acp 0.117.1, the parity probe's `queueCancel`).
     */
    untaken() {
      return queued.some((q) => !q.took && !q.done);
    },
    /**
     * Whether a prompt of words this turn queued is out at the agent: taken, its answer not come yet. Claude's adapter
     * answers the prompt the words joined as it takes them (`end_turn`), and the turn's work goes on under theirs (the
     * lead's X14c: chat 4wtlhhsi's turn 15).
     */
    running() {
      return queued.some((q) => q.took && !q.done);
    },
    /**
     * The next answer, in the order the words were queued, of a prompt the agent took and answered cancelled at a step
     * the turn was cut at (`cut`, read as that answer comes): the turn goes on from it as from its own prompt's. The
     * agent answers what it queued in order, so the answers of prompts it took before that one came before it: the
     * turn reads them with it (`before`), in order, never after the prompt it goes on with. `drained` reads none of
     * them more; the answers that come after it stay the drain's. Each answer is judged here once, whatever is cut
     * later. Null once every prompt queued so far is answered with none such. Rejects, as `drained` does, with the
     * failure of a prompt the agent took before it.
     * @param {() => boolean} cut
     * @returns {Promise<{ answer: any, before: any[] } | null>}
     */
    async cutAnswer(cut) {
      while (cutRead < queued.length) {
        const q = queued[cutRead];
        const answer = await q.answer.catch(() => null);
        cutRead++;
        if (!(q.took && answer?.stopReason === "cancelled" && cut())) continue;
        const before = [];
        for (const p of queued.slice(passed, cutRead - 1))
          if (p.took) {
            before.push(await p.answer);
            p.read = true;
          }
        passed = cutRead;
        q.read = true;
        return { answer, before };
      }
      return null;
    },
    /**
     * Once every prompt queued is answered, those queued meanwhile too, the turn takes no more. → the answers of those
     * the agent took that the turn has not read (`cutAnswer`), in order, with how. Rejects with the failure of one it
     * took; the failure of one it never took is handed to `untaken` — the agent may have lost the session under it.
     * @param {(e: unknown) => void} [untaken]
     * @returns {Promise<{ answer: any, took: true | "after" }[]>}
     */
    async drained(untaken = () => {}) {
      /** @type {{ answer: any, took: true | "after" }[]} */
      const answers = [];
      for (let i = 0; i < queued.length; i++) {
        const q = queued[i];
        if (q.read) continue;
        const answer = await q.answer.catch((e) => {
          if (q.took) throw e;
          untaken(e);
          return null;
        });
        if (q.took) answers.push({ answer, took: q.took });
      }
      closed = true;
      return answers;
    },
    /**
     * The turn ended before its prompts were all answered (it failed): no more go out, and those still waiting at the
     * agent are let go — `cancel` drops them from its queue. Settled once each is answered.
     * @param {() => void} cancel
     */
    async letGo(cancel) {
      closed = true;
      if (!queued.some((q) => !q.done)) return;
      cancel();
      await Promise.allSettled(queued.map((q) => q.answer));
    },
  };
}

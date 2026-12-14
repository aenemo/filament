// @ts-check

/** @param {{ ttftMs?: number } | null | undefined} speed */
export const summaryIdleMs = speed => Math.max(90000, 2 * (Number(speed?.ttftMs) || 0));

/** A summary may take minutes while thinking. Only silence ends it.
 * @template T
 * @param {AbortSignal | null} stop
 * @param {(signal: AbortSignal, received: () => void, waiting: (queued: boolean) => void) => Promise<T>} write
 */
export async function withSummaryClock(stop, write, idleMs = 90_000) {
  const idle = new AbortController();
  const signal = stop ? AbortSignal.any([stop, idle.signal]) : idle.signal;
  const expire = () => idle.abort(new Error(`summary received no data for ${idleMs / 1000} seconds`));
  let timer = setTimeout(expire, idleMs);
  let queued = false;
  const reset = () => {
    clearTimeout(timer);
    if (!queued && !signal.aborted) timer = setTimeout(expire, idleMs);
  };
  try {
    signal.throwIfAborted();
    const result = await write(signal, reset, waiting => {
      queued = waiting;
      reset();
    });
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

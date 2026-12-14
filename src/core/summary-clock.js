// @ts-check

/** A summary may take minutes while thinking. Only silence ends it.
 * @template T
 * @param {AbortSignal | null} stop
 * @param {(signal: AbortSignal, received: () => void) => Promise<T>} write
 */
export async function withSummaryClock(stop, write, idleMs = 90_000) {
  const idle = new AbortController();
  const signal = stop ? AbortSignal.any([stop, idle.signal]) : idle.signal;
  const expire = () => idle.abort(new Error(`summary received no data for ${idleMs / 1000} seconds`));
  let timer = setTimeout(expire, idleMs);
  try {
    signal.throwIfAborted();
    const result = await write(signal, () => {
      clearTimeout(timer);
      if (!signal.aborted) timer = setTimeout(expire, idleMs);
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

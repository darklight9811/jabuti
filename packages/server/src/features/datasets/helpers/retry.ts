/** Errors worth trying again: the network dropped or the server is busy or briefly down. Bad input and "not found" are not. */
export const transient = (e: unknown) => /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|EPIPE|socket|fetch failed|timed? ?out|aborted|HTTP (408|425|429|5\d\d)/i.test(String((e as Error)?.message ?? e));

/** Run `fn`, and when it fails for a transient reason wait (1s, 2s, 4s, ...) and run it again, up to `tries` times in all. `onRetry` is told before each wait. */
export const retrying = async <T>(
  fn: () => Promise<T>,
  o: { tries?: number; wait?: (ms: number) => Promise<unknown>; onRetry?: (e: unknown, attempt: number, tries: number) => void; stop?: () => boolean } = {},
): Promise<T> => {
  const tries = o.tries ?? 5,
    wait = o.wait ?? ((ms) => Bun.sleep(ms));
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !transient(e) || o.stop?.()) throw e;
      o.onRetry?.(e, i, tries);
      await wait(1000 * 2 ** (i - 1));
    }
  }
};

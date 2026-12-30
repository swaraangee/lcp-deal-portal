/** Neon puts an idle database to sleep; the first query after that can fail while it wakes. */
const WAKING = /^P(?:1001|1002|1008|1017|2024)$/;
const isConnectionError = (e: unknown) => {
  const x = e as { code?: string; errorCode?: string; message?: string };
  return WAKING.test(x?.code ?? x?.errorCode ?? "") || /can't reach database server|connection (?:terminated|closed|reset|timed out)|ECONNRESET|ETIMEDOUT/i.test(x?.message ?? "");
};

/** Retries only when the database couldn't be reached. Use for writes that are safe to repeat. */
export async function withDbRetry<T>(fn: () => Promise<T>, waitsMs = [1_000, 3_000, 6_000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= waitsMs.length || !isConnectionError(e)) throw e;
      await new Promise((r) => setTimeout(r, waitsMs[i]));
    }
  }
}

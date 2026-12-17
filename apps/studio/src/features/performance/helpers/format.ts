import type { PerfRun } from "../domain/schemas";

export const megabytes = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
/** Tokens per second against the run recorded just before it, as a percentage (null for the first one). */
export const changeVsPrevious = (r: PerfRun, previous?: PerfRun) => (previous && previous.tokensPerSec ? (r.tokensPerSec / previous.tokensPerSec - 1) * 100 : null);

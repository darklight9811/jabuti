export { clipL2, addNoise, gaussians, epsilon, Accountant } from "./helpers/dp.ts";
export { newKeyPair, maskUpdate, sumMasked, rosterTag, scaleFor, type Roster } from "./helpers/secagg.ts";

/** Per-job privacy settings. */
export interface Privacy {
  /** L2 bound on what one worker may contribute per round (required for DP and for secure aggregation). */
  clip?: number;
  /** noise multiplier z: the summed update gets N(0, (z * clip)^2) noise in total, each worker adding its 1/sqrt(expected) share */
  noise?: number;
  /** how many workers share the noise (default 1: every worker adds the full amount, safe but noisy) */
  expected?: number;
  delta?: number;
  /** stop training when epsilon would pass this */
  maxEpsilon?: number;
  /** pairwise-masked updates: the coordinator learns only the sum, never one worker's update */
  secure?: boolean;
  /** secure rounds wait until at least this many workers can mask against each other (default 2) */
  minWorkers?: number;
}

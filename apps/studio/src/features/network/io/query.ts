import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { act } from "@/shared/lib/query";
import { Matrix, Nat, Presets, Scaling, Sim } from "../domain/schemas";

export const presetsQuery = () => queryOptions({ queryKey: ["nat-presets"], queryFn: () => api(Presets, "GET", "network/presets") });
/** Fetched on demand (refetch), not on mount. */
export const matrixQuery = () => queryOptions({ queryKey: ["nat-matrix"], queryFn: () => api(Matrix, "GET", "network/matrix"), enabled: false });
export const simulate = act(Sim, "POST", "sim");
export const simulateScaling = act(Scaling, "POST", "sim/scaling");
export const simulateNat = act(Nat, "POST", "network/simulate");

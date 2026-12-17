import { useMutation, useQuery } from "@tanstack/react-query";
import { matrixQuery, presetsQuery, simulate, simulateNat, simulateScaling } from "./query";

export const useNatPresets = () => useQuery(presetsQuery());
export const useNatMatrix = () => useQuery(matrixQuery());
export const useSimulate = () => useMutation(simulate());
export const useSimulateScaling = () => useMutation(simulateScaling());
export const useSimulateNat = () => useMutation(simulateNat());

import { useQuery } from "@tanstack/react-query";
import { stepsQuery, storageQuery } from "./query";

export const useStorage = (enabled: boolean) => useQuery(storageQuery(enabled));
export const useJoinSteps = (enabled: boolean) => useQuery(stepsQuery(enabled));

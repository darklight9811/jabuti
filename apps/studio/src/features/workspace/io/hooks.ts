import { useLiveQuery } from "@tanstack/react-db";
import { mixtures, sources } from "./collections";
import { useQuery } from "@tanstack/react-query";
import { stateQuery } from "./query";

/** Sources, mixtures, tokenizers and the models on the server. */
export const useServerState = () => useQuery(stateQuery());

/** Live (optimistic) views of the two collections. */
export const useSources = () => useLiveQuery({ query: (q) => q.from({ s: sources }) }).data;
export const useMixtures = () => useLiveQuery({ query: (q) => q.from({ m: mixtures }) }).data;

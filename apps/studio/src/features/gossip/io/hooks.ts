import { useMutation, useQuery } from "@tanstack/react-query";
import { changePeer, gossipQuery, runRounds, startSwarm } from "./query";

export const useSwarm = () => useQuery(gossipQuery());
export const useRunRounds = () => useMutation(runRounds());
export const useChangePeer = () => useMutation(changePeer());
export const useStartSwarm = () => useMutation(startSwarm());

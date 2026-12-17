import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { act } from "@/shared/lib/query";
import { Swarm } from "../domain/schemas";

const REFRESH = [["gossip"], ["chunks"]];
export const gossipQuery = () => queryOptions({ queryKey: ["gossip"], queryFn: () => api(Swarm, "GET", "gossip") });
export const runRounds = act(Swarm, "POST", "gossip/run", REFRESH);
export const changePeer = act(Swarm, "POST", "gossip/peer", REFRESH);
export const startSwarm = act(Swarm, "POST", "gossip/start", REFRESH);

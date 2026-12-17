import type { Swarm } from "../domain/schemas";

/** Peers on a circle of 300 px: id -> [x, y]. */
export const circle = (peers: Swarm["peers"]) => Object.fromEntries(peers.map((p, i, a) => { const t = (2 * Math.PI * i) / Math.max(1, a.length); return [p.id, [150 + 110 * Math.cos(t), 150 + 110 * Math.sin(t)] as const]; }));

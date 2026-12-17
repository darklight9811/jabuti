export { peer, type PeerProfile } from "./domain/profile.ts";
export { simLink, type PeerStats } from "./domain/link.ts";
export { simulate, scaling, demoJob, type SimOpts, type SimReport } from "./app/run.ts";
export { simulateNet, connectionAlive, MAPPING_TTL, PRESETS as NAT_PRESETS, type NetOpts, type Preset, type RelayMode, type SimPeer } from "./app/nat.ts";

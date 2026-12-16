export { peer, type PeerProfile, type Behavior } from "./profile.ts";
export { simLink, corrupt, type PeerStats } from "./link.ts";
export { simulate, scaling, demoJob, type SimOpts, type SimReport } from "./run.ts";
export { simulateNet, connectionAlive, MAPPING_TTL, PRESETS as NAT_PRESETS, type NetOpts, type Preset, type RelayMode, type SimPeer } from "./nat.ts";
export * as abuseDrills from "./abuse-drills/index.ts";

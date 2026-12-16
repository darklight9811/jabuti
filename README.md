# jabuti
An LLM from scratch in Bun. Directories are features (vertical slices), not layers.

| slice | purpose |
|---|---|
| `tensor` | arrays + autograd, swappable backend |
| `model` | transformer |
| `tokenizers` | pluggable per-modality (text, image, audio, yours) |
| `datasets` | custom data sources + mixtures |
| `training` | loop, optimizer, checkpoints |
| `distributed` | multi-instance training over HTTP/WebSocket, sync or async |
| `inference` | generation |
| `studio` | web UI to orchestrate it all |

Rule: slices talk through each other's `index.ts` only.

## Roadmap (one PR each)
1. Skeleton + contracts
2. tensor + autograd
3. model
4. training loop
5. inference
6. datasets
7. distributed: coordinator/worker + HTTP transport, sync
8. distributed: WebSocket transport + async strategy
9. studio: web UI (data, tokenizers, training, generation)

Toward a decentralized, peer-contributed network (after the MVP). Order matters: cut communication first, decentralize data before control, test with a simulator.

10. network simulator: 20+ in-process fake peers with injected latency, drops and bad actors (used by every later PR's tests)
11. local steps + compressed weight deltas (DiLoCo-style, int8/top-k with error feedback)
12. content-addressed chunk store: checkpoints and datasets referenced by hash, fetched torrent-style from any peer
13. aggregator hierarchy (senders -> aggregators -> root, sample-weighted merging) + robust aggregation (clipping, median/trimmed mean), duplicate-shard verification, signed hash-chained contribution ledger
14. LoRA-style adapters: peers train and share only small adapters over a frozen, chunk-distributed base (10-100x less compute, memory and bandwidth)
15. gossip averaging + peer-to-peer transport (WebRTC/libp2p), rotating signed-checkpoint publisher instead of a central coordinator
16. WebGPU backend so browser tabs can contribute with no install
17. remaining cost reduction: mixed precision/quantized weights, activation checkpointing, curriculum + data deduplication, distillation from a larger model, inference-only/consumer role

**Web-first rule:** every capability must be operable from the studio, not only the CLI. Each PR from 9 onward ships its UI with it, e.g. 10: run simulated networks from the browser; 11: sync interval/compression controls and per-peer bandwidth; 12: dataset/checkpoint browser with seeders and download progress; 13: aggregator tree, peer reputation, rejected updates, ledger viewer; 14: adapter manager (train, publish, merge); 15: peer map, join/leave, per-group vs global loss; 16: backend picker; 17: precision/cost controls. The CLI stays a thin wrapper over the same HTTP API the studio uses.

`bun install && bun test`

# jabuti
An LLM from scratch in Bun. Directories are features (vertical slices), not layers. Pure TypeScript, no ML dependencies.

| slice | purpose |
|---|---|
| `tensor` | arrays + autograd, swappable matmul backend |
| `model` | GPT transformer |
| `tokenizers` | pluggable per-modality (text, image, audio, yours) |
| `datasets` | custom data sources + weighted mixtures |
| `training` | AdamW, checkpoints |
| `distributed` | multi-instance training: HTTP or WebSocket, sync or async |
| `inference` | generation |
| `studio` | web UI to orchestrate it all |

Rule: slices talk through each other's `index.ts` only.

## Quick start
```
bun install && bun test
bun src/cli.ts studio                       # UI at http://localhost:3000
bun src/cli.ts train --folder ./corpus --steps 500 --out model.ckpt
bun src/cli.ts generate --ckpt model.ckpt --prompt "the "
```
Parallel, across machines:
```
bun src/cli.ts coordinate --folder ./corpus --port 8787 --strategy sync   # or async
bun src/cli.ts worker --url http://host:8787        # or ws://host:8787/ws, as many as you like
```

## Add your own tokenizer (image, audio, ...)
Implement `Tokenizer` (`src/tokenizers/tokenizer.ts`), call `register()`; it appears in the studio and in mixtures.

## Known limits (MVP)
CPU-only and slow (toy-scale models); text/bytes is the only shipped tokenizer; modalities share one id space; workers load data from their own disk; gradients travel uncompressed.

## Roadmap
Done (one PR each): skeleton, tensor+autograd, model, training, inference, datasets, distributed (HTTP/WebSocket, sync/async), studio.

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

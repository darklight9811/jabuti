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

Toward a peer-contributed network (after the MVP):

10. local steps + compressed weight deltas (DiLoCo-style), so peers can sync rarely over slow links
11. content-addressed chunk store: checkpoints and datasets referenced by hash, fetched torrent-style from any peer
12. robust aggregation (clipping, median/trimmed mean), duplicate-shard verification, signed hash-chained contribution ledger
13. peer-to-peer transport (WebRTC/libp2p) and gossip averaging, so no central coordinator is required

**Web-first rule:** every capability must be operable from the studio, not only the CLI. Each PR from 9 onward ships its UI with it, e.g. 10: sync interval/compression controls and per-peer bandwidth; 11: dataset/checkpoint browser with seeders and download progress; 12: peer reputation, rejected updates, ledger viewer; 13: peer map, join/leave, network-wide loss and contribution stats. The CLI stays a thin wrapper over the same HTTP API the studio uses.

`bun install && bun test`

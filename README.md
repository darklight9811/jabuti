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
1. Skeleton + contracts (this)
2. tensor + autograd
3. model
4. training loop
5. inference
6. datasets
7. distributed: coordinator/worker + HTTP transport, sync
8. distributed: WebSocket transport + async strategy
9. studio

`bun install && bun test`

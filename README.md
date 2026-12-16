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
BPE tokenizer, WebGPU/native matmul backend, gradient compression, image/audio reference tokenizers, worker-side data streaming.

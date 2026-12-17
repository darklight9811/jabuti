# jabuti
An LLM from scratch in Bun. Directories are features (vertical slices), not layers. Pure TypeScript with no ML dependencies; an optional Rust library and an optional NVIDIA GPU backend make it fast.

| slice | purpose |
|---|---|
| `tensor` | arrays + autograd, swappable backends: `cpu`, `blocked`, `native` (Rust), `cuda` (NVIDIA) |
| `model` | GPT transformer |
| `tokenizers` | pluggable per-modality (text, image, audio, yours) |
| `datasets` | custom data sources + weighted mixtures |
| `training` | AdamW, checkpoints |
| `distributed` | multi-instance training: HTTP or WebSocket, sync or async |
| `inference` | generation |
| `api` | JSON API of the model server (training, generation, evals, governance...) |

Rule: slices talk through each other's `index.ts` only.

## Layout (monorepo, bun workspaces)
| path | what |
|---|---|
| `packages/server` | the model server: all slices above, the CLI and the HTTP API. No UI. |
| `native` | optional Rust library (threaded AVX2 matmul, tensor ops, AdamW, BPE encode) that Bun loads over `bun:ffi`. Build with `bun run build:native`. |
| `apps/studio` | the web UI: TanStack Start + Query + Table + Charts + DB, arktype validating every API response. Talks to the server through `/api` (set `JABUTI_URL`, default `http://localhost:3000`). |

Run everything from the repo root (`data/`, `docs/` and `bench/` paths are relative to it).

## Quick start
```
bun install && bun run test
bun run serve                                              # model server + API on :3000
bun run studio                                             # UI on http://localhost:3001
bun packages/server/src/cli.ts train --folder ./corpus --steps 500 --out model.ckpt
bun packages/server/src/cli.ts generate --ckpt model.ckpt --prompt "the "
```
Parallel, across machines:
```
bun packages/server/src/cli.ts coordinate --folder ./corpus --port 8787 --strategy sync   # or async
bun packages/server/src/cli.ts worker --url http://host:8787        # or ws://host:8787/ws, as many as you like
```

## Backends
Pick one per job (studio: new run, Backend; CLI/API: `backend`). Everything works without the optional ones; they only appear when they can run on the machine.

| backend | needs | what it does | medium model step* |
|---|---|---|---|
| `cpu`, `blocked` | nothing | plain TypeScript loops | about 9 s |
| `native` | the prebuilt library (`bun run fetch:native`, Linux/macOS/Windows, x64 and arm64) or a Rust toolchain (`bun run build:native`) | threaded AVX2+FMA matmul and every tensor op and AdamW in Rust, plus a 16x faster BPE encode and an 8x faster BPE trainer, and the update codecs, DP clipping/noise, secure-aggregation masks weight averaging (5-10x) and the source PII scan/redact pass (14x on PII-dense text) | about 0.4 s |
| `cuda-fp8` | NVIDIA GPU with compute capability 8.9+ (Ada, Hopper, Blackwell) | `cuda` with the weight matmuls on the FP8 tensor cores (`mma.sync.m16n8k32`, E4M3 forward, E5M2 gradients, one scale per row of the contracted dimension, f32 accumulate): real FP8 hardware, same numerics as `native-fp8` to about 0.9995 cosine, with a scale per row per 128 of K. Up to 5x `cuda` per large matmul on this laptop GPU (18.9 vs 3.5 TFLOPS at 4096³) and 1.3-1.5x per whole training step | about 0.2 s |
| `native-fp8` | same as `native` | weight matmuls with FP8 operands (E4M3 forward, E5M2 gradients, per-tile scales, f32 accumulate and master weights): the FP8 training recipe's numerics, emulated. Not faster (about 1.5x slower): it is for checking that a run converges in FP8 | about 0.3 s |
| `cuda` | an NVIDIA GPU and its driver (no CUDA toolkit) | matmul, the tensor ops and AdamW on the GPU through the driver API, weights uploaded once per step | about 55 ms |

\* dim 128, 4 layers, batch 16 x ctx 128, on an i7-13620H and an RTX 4050 laptop GPU. `JABUTI_THREADS` sets the `native` thread count, `JABUTI_NATIVE` points at another build of the library (otherwise a local build is used, then `native/bin/`), `JABUTI_NATIVE_BPE=0` forces the TypeScript tokenizer. Details in `packages/server/src/features/tensor/README.md`.

## Add your own tokenizer (image, audio, ...)
Implement `Tokenizer` (`src/tokenizers/tokenizer.ts`), call `register()`; it appears in the studio and in mixtures.

## Known limits (MVP)
toy-scale models (fast only with the `native` or `cuda` backend); text/bytes is the only shipped tokenizer; modalities share one id space; workers load data from their own disk; gradients travel uncompressed.

## Roadmap (one PR each)
1. ✅ Skeleton + contracts
2. ✅ tensor + autograd
3. ✅ model
4. ✅ training loop
5. ✅ inference
6. ✅ datasets
7. ✅ distributed: coordinator/worker + HTTP transport, sync
8. ✅ distributed: WebSocket transport + async strategy
9. ✅ studio: web UI (data, tokenizers, training, generation); now `apps/studio`

### Goal: a Brazilian flagship model
Not the biggest model, the best one for Brazil. Strategy: adapt a strong open base (continued pretraining, instruction tuning, adapters) to PT-BR, then decentralize who contributes compute and data. The from-scratch stack stays as the proof of concept and learning path.

**Benchmarkability (cross-cutting, first):** the whole process must be measurable so bottlenecks are found with data, not guesses.

10. ✅ `bench` slice: spans/metrics API used by every slice. Tokens/s, step time and a per-phase breakdown (data load, tokenize, forward, backward, optimizer, serialize, network send, aggregate, idle/wait per worker), kernel microbenchmarks (matmul GFLOPS per backend, per-op time), memory use, network metrics (bytes, RTT, staleness, drop rate). Chrome-trace/Perfetto export, saved baselines and regression checks in CI, a bottleneck report (compute- vs communication- vs data-bound), and scaling curves from the simulator. Every later PR must add its own spans and benchmarks.

**Phase A: PT-BR path (after benchmarking)**

11. ✅ open-checkpoint loader (safetensors) + matching base tokenizer, so we start from an open model (check its licence allows commercial use)
12. ✅ PT-BR tokenizer training (fewer tokens per text: accents, cedilla, common words)
13. ✅ evaluation suite + leaderboard in the studio, run on every checkpoint: ENEM/vestibular, OAB, BLUEX, ASSIN/ASSIN2, HateBR, plus a held-out human-rated set (legal, bureaucracy, health triage, support)
14. ✅ data governance: provenance (hash + signer) and licence tracking per sample, PII filtering (LGPD), opt-out/deletion requests, source allow-lists (open gov data, Wikipedia pt, legislation, theses, licensed domain data)
15. ✅ instruction + preference data collection in the web UI, with Brazilian reviewers and red-teaming for culture/safety (politics, religion, race, indigenous peoples)
16. ✅ LoRA-style adapters: train and share only small adapters over a frozen base (10-100x less compute, memory and bandwidth)

**Phase B: decentralize** (order matters: cut communication first, data before control, test with a simulator)

17. ✅ network simulator: 20+ in-process fake peers with injected latency, drops and bad actors (used by every later PR's tests)
18. ✅ local steps + compressed weight deltas (DiLoCo-style, int8/top-k with error feedback)
19. ✅ content-addressed chunk store: base checkpoints, adapters and datasets referenced by hash, fetched torrent-style from any peer
20. ✅ aggregator hierarchy (senders -> aggregators -> root, sample-weighted merging)
21. ✅ gossip averaging + peer-to-peer transport (WebRTC/libp2p), rotating signed-checkpoint publisher instead of a central coordinator
22. ✅ differential privacy + secure aggregation, for sensitive domains (health, law)
23. ✅ (partial) WebGPU backend so browser tabs can contribute with no install
24. ✅ remaining cost reduction: mixed precision/quantized weights, activation checkpointing, curriculum + data deduplication, distillation from a larger model, inference-only/consumer role

**Release governance:** who curates, who approves a checkpoint for release, how bad contributions are rolled back. Decentralized compute still needs a release process.

**Web-first rule:** every capability must be operable from the studio, not only the CLI. Each PR from 9 onward ships its UI with it, e.g. 10: performance tab (timeline, per-phase breakdown, bottleneck report, run comparison); 11: model/tokenizer import; 12: tokenizer trainer with tokens-per-text comparison; 13: leaderboard and per-checkpoint eval history; 14: data provenance browser, PII flags, deletion requests; 15: annotation and review queues; 16: adapter manager (train, publish, merge); 17: run simulated networks; 18: sync interval/compression controls and per-peer bandwidth; 19: dataset/checkpoint browser with seeders; 20: aggregator tree, reputation, rejected updates, ledger viewer; 21: peer map, join/leave, per-group vs global loss; 22: privacy budget; 23: backend picker; 24: precision/cost controls. The CLI stays a thin wrapper over the same HTTP API the studio uses.

`bun install && bun test` (the Rust and GPU tests skip themselves when the library is not built or there is no GPU; `bun run build:native` first to run them)

## Performance
`bun run bench` (kernel GFLOPS, per-op ms, tokens/s, step ms) compares against `bench/baseline.json` (`bun run bench:save` to create it on your machine; baselines are hardware-specific so it is git-ignored). The studio's Performance section shows the per-worker breakdown (forward / backward / data / transfer / barrier wait), bottleneck verdict, bytes, staleness, drop rate, run history and a Perfetto trace download.

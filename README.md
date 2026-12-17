<div align="center">

# 🐢 jabuti

**An LLM from scratch in Bun, built to become a Brazilian flagship model.**

Pure TypeScript, no ML dependencies. Optional Rust and NVIDIA GPU backends make it fast.

[![ci](https://github.com/darklight9811/jabuti/actions/workflows/ci.yml/badge.svg)](https://github.com/darklight9811/jabuti/actions/workflows/ci.yml)
[![native](https://github.com/darklight9811/jabuti/actions/workflows/native.yml/badge.svg)](https://github.com/darklight9811/jabuti/actions/workflows/native.yml)
![runtime](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)
![language](https://img.shields.io/badge/TypeScript-Rust-3178c6?logo=typescript&logoColor=white)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)

[Quick start](#-quick-start) · [Backends](#-backends) · [Contributing](CONTRIBUTING.md) · [Onboarding](docs/onboarding.md)

</div>

---

## ✨ Highlights

- 🧱 **Vertical slices**: directories are features, not layers; slices talk through each other's `index.ts` only.
- ⚡ **Swappable backends**: `cpu`, `blocked`, `native` (Rust), `cuda` and `cuda-fp8` (NVIDIA), from about 9 s down to about 0.2 s per step.
- 🌐 **Decentralized training**: HTTP/WebSocket, sync or async, compressed deltas, gossip, secure aggregation.
- 🖥️ **Web-first**: everything is operable from the studio; the CLI is a thin wrapper over the same API.
- 📏 **Benchmarkable**: spans, metrics, Perfetto traces and CI regression checks in every slice.

## 🧩 Slices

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

## 🗂️ Layout (monorepo, bun workspaces)
| path | what |
|---|---|
| `packages/server` | the model server: all slices above, the CLI and the HTTP API. No UI. |
| `native` | optional Rust library (threaded AVX2 matmul, tensor ops, AdamW, BPE encode) that Bun loads over `bun:ffi`. Build with `bun run build:native`. |
| `apps/studio` | the web UI: TanStack Start + Query + Table + Charts + DB, arktype validating every API response. Talks to the server through `/api` (set `JABUTI_URL`, default `http://localhost:3000`). |

Run everything from the repo root (`data/`, `docs/` and `bench/` paths are relative to it).

## 🚀 Quick start
```sh
bun install && bun run test
bun run serve                                              # model server + API on :3000
bun run studio                                             # UI on http://localhost:3001
bun packages/server/src/cli.ts train --folder ./corpus --steps 500 --out model.ckpt
bun packages/server/src/cli.ts generate --ckpt model.ckpt --prompt "the "
```
Parallel, across machines:
```sh
bun packages/server/src/cli.ts coordinate --folder ./corpus --port 8787 --strategy sync   # or async
bun packages/server/src/cli.ts worker --url http://host:8787        # or ws://host:8787/ws, as many as you like
```

## 🔧 Backends
Pick one per job (studio: new run, Backend; CLI/API: `backend`). Everything works without the optional ones; they only appear when they can run on the machine.

| backend | needs | what it does | medium model step* |
|---|---|---|---|
| `cpu`, `blocked` | nothing | plain TypeScript loops | about 9 s |
| `native` | the prebuilt library (`bun run fetch:native`, Linux/macOS/Windows, x64 and arm64) or a Rust toolchain (`bun run build:native`) | threaded AVX2+FMA matmul and every tensor op and AdamW in Rust, plus a 16x faster BPE encode and an 8x faster BPE trainer, and the update codecs, DP clipping/noise, secure-aggregation masks weight averaging (5-10x) and the source PII scan/redact pass (14x on PII-dense text) | about 0.4 s |
| `cuda-fp8` | NVIDIA GPU with compute capability 8.9+ (Ada, Hopper, Blackwell) | `cuda` with the weight matmuls on the FP8 tensor cores (`mma.sync.m16n8k32`, E4M3 forward, E5M2 gradients, one scale per row of the contracted dimension, f32 accumulate): real FP8 hardware, same numerics as `native-fp8` to about 0.9995 cosine, with a scale per row per 128 of K. Up to 5x `cuda` per large matmul on this laptop GPU (18.9 vs 3.5 TFLOPS at 4096³) and 1.3-1.5x per whole training step | about 0.2 s |
| `native-fp8` | same as `native` | weight matmuls with FP8 operands (E4M3 forward, E5M2 gradients, per-tile scales, f32 accumulate and master weights): the FP8 training recipe's numerics, emulated. Not faster (about 1.5x slower): it is for checking that a run converges in FP8 | about 0.3 s |
| `cuda` | an NVIDIA GPU and its driver (no CUDA toolkit) | matmul, the tensor ops and AdamW on the GPU through the driver API, weights uploaded once per step | about 55 ms |

\* dim 128, 4 layers, batch 16 x ctx 128, on an i7-13620H and an RTX 4050 laptop GPU. `JABUTI_THREADS` sets the `native` thread count, `JABUTI_NATIVE` points at another build of the library (otherwise a local build is used, then `native/bin/`), `JABUTI_NATIVE_BPE=0` forces the TypeScript tokenizer. Details in `packages/server/src/features/tensor/README.md`.

## 🔌 Add your own tokenizer (image, audio, ...)
Implement `Tokenizer` (`src/tokenizers/tokenizer.ts`), call `register()`; it appears in the studio and in mixtures.

## ⚠️ Known limits (MVP)
toy-scale models (fast only with the `native` or `cuda` backend); text/bytes is the only shipped tokenizer; modalities share one id space; workers load data from their own disk; gradients travel uncompressed.

## ✅ Testing
`bun install && bun test` (the Rust and GPU tests skip themselves when the library is not built or there is no GPU; `bun run build:native` first to run them)

## 📈 Performance
`bun run bench` (kernel GFLOPS, per-op ms, tokens/s, step ms) compares against `bench/baseline.json` (`bun run bench:save` to create it on your machine; baselines are hardware-specific so it is git-ignored). The studio's Performance section shows the per-worker breakdown (forward / backward / data / transfer / barrier wait), bottleneck verdict, bytes, staleness, drop rate, run history and a Perfetto trace download.

## 🤝 Contributing
Contributions are welcome: code, benchmarks, PT-BR evals, data governance, docs. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Good first steps are in [docs/onboarding.md](docs/onboarding.md).

## 📄 License
[MIT](LICENSE)

<div align="center">

<img src="apps/studio/public/logo.svg" width="112" alt="jabuti logo">

# jabuti

**A studio for anyone to build their own LLM, with friends lending their machines to the training.**

No machine-learning knowledge required, and training can be shared between machines, so AI brings people together instead of isolating them.

Pure TypeScript, no ML dependencies. Optional Rust and NVIDIA GPU backends make it fast.

[![ci](https://github.com/darklight9811/jabuti/actions/workflows/ci.yml/badge.svg)](https://github.com/darklight9811/jabuti/actions/workflows/ci.yml)
[![native](https://github.com/darklight9811/jabuti/actions/workflows/native.yml/badge.svg)](https://github.com/darklight9811/jabuti/actions/workflows/native.yml)
![runtime](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)
![language](https://img.shields.io/badge/TypeScript-Rust-3178c6?logo=typescript&logoColor=white)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)

[Quick start](#-quick-start) · [Rust kernels](#-rust-kernels-optional) · [Backends](#-backends) · [Community statistics](#-community-statistics) · [Contributing](CONTRIBUTING.md) · [Onboarding](docs/onboarding.md)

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
| `apps/server` | the public entry point `bun run serve` starts: the model server plus storage, health and CORS. |
| `apps/leaderboard` | the public community statistics of runs shared anonymously ([details](apps/leaderboard/README.md)). |
| `native` | optional Rust crate with the fast CPU kernels ([setup](#-rust-kernels-optional)). |
| `apps/studio` | the web UI: TanStack Start + Query + Table + Charts + DB, arktype validating every API response. Calls the server's `/api` directly; it asks for the server URL on first run (or set `VITE_JABUTI_URL`). |

Run everything from the repo root (`data/`, `docs/` and `bench/` paths are relative to it).

## 🚀 Quick start

**Without installing anything:** download the file for your system from the [latest release](https://github.com/darklight9811/jabuti/releases/latest) and run it, then open http://localhost:3001. It keeps your data in a `data/` folder beside where you run it. On macOS and Linux, allow it to run first (`chmod +x jabuti-*`; macOS also asks you to approve it in Privacy & Security). The Rust kernels are not inside: point `JABUTI_NATIVE` at the library from the same release to use them.

**From source:**

You need [Git](https://git-scm.com) and [Bun](https://bun.sh). Rust and an NVIDIA GPU are optional.

```sh
git clone https://github.com/darklight9811/jabuti.git
cd jabuti
bun install
bun run test
```

Then start the server and the studio, each in its own terminal:

```sh
bun run serve    # model server + API on http://localhost:3000
```

```sh
bun run studio   # web UI on http://localhost:3001
```

Open http://localhost:3001, enter the server URL and create the owner account.

To train and generate from the command line instead, put some text files in `./corpus`:

```sh
bun packages/server/src/cli.ts train --folder ./corpus --steps 500 --out model.ckpt
bun packages/server/src/cli.ts generate --ckpt model.ckpt --prompt "the "
```

### Server settings

Environment variables read by `bun run serve`:

| variable | default | what |
|---|---|---|
| `PORT` | `3000` | port to listen on |
| `HOST` | `127.0.0.1` | set to `0.0.0.0` to let other machines connect |
| `JABUTI_PUBLIC_URL` | `http://localhost:<PORT>` | the URL the server reports as its own |
| `JABUTI_ORIGINS` | `http://localhost:3001,http://127.0.0.1:3001` | browser origins allowed to call the API |
| `JABUTI_JOIN_KEY` | made on first use | key other machines use to join runs |
| `JABUTI_STATS_URL` | `https://jabuti.yamiassu.com.br` | where opted-in runs are sent ([community statistics](#-community-statistics)); empty sends nothing |

## 📊 Community statistics

[**jabuti community**](https://jabuti.yamiassu.com.br) shows what shared training runs have taught: trainings, tokens and time so far, extra workers lent to each other's runs, settings to start from and, on its data page, every run. It is cooperation, not a contest.

Sharing is off unless the owner ticks the box at sign-up or turns it on in Settings. A shared run is anonymous: model shape, settings, losses, duration, helper count and the ids of public Hugging Face datasets. Never your data, names or files. `JABUTI_STATS_URL` sends runs to another instance, or nowhere when set empty; [run your own](apps/leaderboard/README.md) with `bun run leaderboard`.

## 🦀 Rust kernels (optional)

`native/` is a Rust library that Bun loads over `bun:ffi`: threaded matmul (AVX2+FMA on x64, NEON on arm64), the tensor ops, AdamW, the BPE tokenizer and more. It adds the `native` and `native-fp8` backends and takes a medium-model step from about 9 s to about 0.4 s. Without it everything still works, in plain TypeScript.

**Build it** from source:

1. Install Rust with [rustup](https://rustup.rs). On Windows also install the Visual Studio C++ Build Tools, which rustup offers to do. On macOS run `xcode-select --install`; on Linux install a C toolchain such as `build-essential`.
2. From the repo root:
   ```sh
   bun run build:native
   ```
3. Restart the server. `native` now shows up in the studio's Backend list.

Run it again after pulling changes to `native/`. To test the crate itself: `cargo test --release --manifest-path native/Cargo.toml`.

**Or download it** without a Rust toolchain: `bun run fetch:native` saves the library for your OS and CPU into `native/bin/`. It comes from the latest [GitHub release](https://github.com/darklight9811/jabuti/releases), so it can be older than `native/` on `main`; `JABUTI_RELEASE=<tag>` picks another one.

The library is looked up in this order: `JABUTI_NATIVE` (a path to the file), then your local build in `native/target/release/`, then `native/bin/`. `JABUTI_THREADS` sets the thread count (default: all logical cores).

**Accounts.** The API needs a sign-in. The first account registered on a server is its **owner** (the studio asks for it on first run), and only the owner can add or remove accounts (Settings, Account). You can change your password there; five wrong passwords for a name lock it for that address for 15 minutes. From a script, send the token that `POST /api/auth/login` returns as `Authorization: Bearer <token>` (`evals-gate` reads it from `JABUTI_TOKEN`).

**Join key.** Machines do not sign in: the worker protocol (`/join`, `/job`, `/weights`, `/push`, `/ws`, chunks) takes a shared key. The studio's owner finds it under Settings, Account (or set `JABUTI_JOIN_KEY` on the server), and a machine joining a run gives it in the Join run dialog or as `JABUTI_JOIN_KEY`. `coordinate` prints one. Servers that trade chunks with each other need the same `JABUTI_JOIN_KEY`. Gossip peers and inference nodes use it too: a swarm shares one `JABUTI_JOIN_KEY` (the first `gossip` peer prints one), and `POST /generate` on an `infer` node needs `Authorization: Bearer <key>`. The relay server, which has no CLI command, takes the key as `relayServer`'s third argument or from the same variable, and is open without one. Everything travels in plain HTTP, so only expose ports on a network you trust or behind TLS. To lend machines across the internet, the owner opens Settings, Account, "Workers from the internet": it checks the bind address, the Windows firewall and the router (UPnP), says what is wrong, and offers a button for each fix jabuti can make itself (listen to other machines, a firewall rule, a router port mapping); anything else comes with the steps or command to run.

Parallel, across machines:
```sh
bun packages/server/src/cli.ts coordinate --folder ./corpus --port 8787 --strategy sync   # or async; prints the join key
JABUTI_JOIN_KEY=<key> bun packages/server/src/cli.ts worker --url http://host:8787        # or ws://host:8787/ws, as many as you like
```

In PowerShell, set the key first: `$env:JABUTI_JOIN_KEY = "<key>"`, then run the `worker` command.

## 🔧 Backends
Pick one per job (studio: new run, Backend; CLI/API: `backend`). Everything works without the optional ones; they only appear when they can run on the machine.

| backend | needs | what it does | medium model step* |
|---|---|---|---|
| `cpu`, `blocked` | nothing | plain TypeScript loops | about 9 s |
| `native` | the [Rust library](#-rust-kernels-optional) (Linux/macOS/Windows, x64 and arm64) | threaded AVX2+FMA matmul and every tensor op and AdamW in Rust, plus a 16x faster BPE encode and an 8x faster BPE trainer, and the update codecs, DP clipping/noise, secure-aggregation masks weight averaging (5-10x) and the source PII scan/redact pass (14x on PII-dense text) | about 0.4 s |
| `cuda-fp8` | NVIDIA GPU with compute capability 8.9+ (Ada, Hopper, Blackwell) | `cuda` with the weight matmuls on the FP8 tensor cores (`mma.sync.m16n8k32`, E4M3 forward, E5M2 gradients, one scale per row of the contracted dimension, f32 accumulate): real FP8 hardware, same numerics as `native-fp8` to about 0.9995 cosine, with a scale per row per 128 of K. Up to 5x `cuda` per large matmul on this laptop GPU (18.9 vs 3.5 TFLOPS at 4096³) and 1.3-1.5x per whole training step | about 0.2 s |
| `native-fp8` | same as `native` | weight matmuls with FP8 operands (E4M3 forward, E5M2 gradients, per-tile scales, f32 accumulate and master weights): the FP8 training recipe's numerics, emulated. Not faster (about 1.5x slower): it is for checking that a run converges in FP8 | about 0.3 s |
| `cuda` | an NVIDIA GPU and its driver (no CUDA toolkit) | matmul, the tensor ops and AdamW on the GPU through the driver API, weights uploaded once per step | about 55 ms |

\* dim 128, 4 layers, batch 16 x ctx 128, on an i7-13620H and an RTX 4050 laptop GPU. `JABUTI_NATIVE_BPE=0` forces the TypeScript tokenizer. Details in `packages/server/src/features/tensor/README.md`.

## 🔌 Add your own tokenizer (image, audio, ...)
Implement `Tokenizer` (`src/tokenizers/tokenizer.ts`), call `register()`; it appears in the studio and in mixtures.

## ⚠️ Known limits (MVP)
toy-scale models (fast only with the `native` or `cuda` backend); text/bytes is the only shipped tokenizer; modalities share one id space; workers load data from their own disk; gradients travel uncompressed.

## ✅ Testing
`bun run fmt` (formats; `--check` only reports), `bun run lint`, `bun run check` (types) and `bun run test`, which CI runs on every PR. Needs Bun 1.5: servers, scripts and tests run with `--aot`. The Rust and GPU tests skip themselves when the library is not built or there is no GPU; run `bun run build:native` first to include the Rust ones.

## 📈 Performance
`bun run bench` (kernel GFLOPS, per-op ms, tokens/s, step ms) compares against `bench/baseline.json` (`bun run bench:save` to create it on your machine; baselines are hardware-specific so it is git-ignored). The studio's Performance section shows the per-worker breakdown (forward / backward / data / transfer / barrier wait), bottleneck verdict, bytes, staleness, drop rate, run history and a Perfetto trace download.

## 🤝 Contributing
Contributions are welcome: code, benchmarks, PT-BR evals, data governance, docs. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Good first steps are in [docs/onboarding.md](docs/onboarding.md).

## 📄 License
[MIT](LICENSE)

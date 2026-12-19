# Contributing to jabuti

Thanks for helping! This guide gets you from clone to merged change.

## Setup

```sh
git clone https://github.com/darklight9811/jabuti.git && cd jabuti
bun install
bun run check && bun run test
```

Needs [Bun](https://bun.sh) 1.5. The Rust (`bun run fetch:native` or `bun run build:native`) and CUDA parts are optional; their tests skip themselves when unavailable. Run everything from the repo root.

## Ground rules

- **Vertical slices.** Code lives in a feature directory (`packages/server/src/features/<slice>`, `apps/studio/src/features/<slice>`). Slices talk through each other's `index.ts` only; never import another slice's internals.
- **No ML dependencies** in the TypeScript core. Speed comes from the optional backends.
- **Web-first.** A new capability must be operable from the studio, not only the CLI. The CLI stays a thin wrapper over the HTTP API.
- **Benchmarkable.** New slices add their own spans and benchmarks (`bench` slice). Check regressions with `bun run bench`.
- **Governance.** Data code must respect provenance, licence tracking, PII filtering (LGPD) and opt-outs; see `docs/governance`.
- **Tests.** Add or update tests with every change. Use the network simulator for anything distributed.

## Workflow

1. Open (or find) an issue first for anything non-trivial, so we agree on the approach.
2. Branch from `main`: `feat/<topic>`, `fix/<topic>` or `docs/<topic>`.
3. Keep changes small and focused: one concern per pull request.
4. Before pushing, all of these must pass (CI runs the same):
   ```sh
   bun run fmt
   bun run lint
   bun run check
   bun run test
   bun run bench -- --tolerance 0.6
   ```
5. Open a pull request using the template and link the issue.

## Commit messages

Short imperative subject (about 70 characters), details in the body when the *why* is not obvious. Example: `Add top-k compression to weight deltas`.

## Reporting bugs and ideas

Use the issue templates. For security problems, do not open a public issue; contact the maintainers privately.

## Code of Conduct

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

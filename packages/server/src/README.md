# api
The model server's JSON API (`bun packages/server/src/cli.ts serve --port 3000`): sources and token stats, mixtures, tokenizers, training (local worker processes plus remote workers on the same port), live job state, generation, evals, governance, simulator. It also hosts the coordinator of the running job. State lives in `data/workspace.json`. No UI here: see `apps/studio`.

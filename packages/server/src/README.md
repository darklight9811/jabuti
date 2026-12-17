# api
The model server's JSON API (`bun packages/server/src/cli.ts serve --port 3000`): sources and token stats, mixtures, tokenizers, training (local worker processes plus remote workers on the same port), live job state, generation, evals, governance, simulator. It also hosts the coordinator of the running job. State lives in `data/workspace.json`. No UI here: see `apps/studio`.

## Layout
`features/<name>/{app,domain,helpers,io,api}`: use-cases, types/schemas, pure helpers, disk/network/db access, and `api/routes.ts` (that feature's HTTP routes; each returns `undefined` for keys that are not its own). Tests, READMEs and fixtures sit at the feature root. `context.ts` holds the state and helpers the routes share (paths, sqlite, MCP pool, chunk store, the running job); `server.ts` composes the routes, the coordinator http/ws and the chunk seed routes.

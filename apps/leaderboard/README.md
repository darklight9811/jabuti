# leaderboard

Shown to people as **jabuti community**: cooperation, not a contest.

The public statistics of shared training runs: a landing page with the headline numbers (`/`) and every table (`/data`). `bun run leaderboard` serves it on http://localhost:3002 (`PORT`, `HOST`, `LEADERBOARD_DB`).

`/datasets` answers the most used datasets as JSON; the studio's import page lists them when the search box is empty.

The public one is https://highscore-prod.apps.upuai.cloud. A model server sends it each finished run only if its owner opted in; `JABUTI_STATS_URL` sends them elsewhere, or nowhere when set empty.

To deploy: build `apps/leaderboard/Dockerfile` with the repository root as context, and mount a persistent disk at `/data`.

What is sent: model shape, training settings, losses, duration and the ids of the public Hugging Face datasets used (`RunStats` in `packages/server/src/features/telemetry`). No other names, paths or machine details; the leaderboard stores the date but not the time or address.

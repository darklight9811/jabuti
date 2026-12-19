# Built from the repository root: the leaderboard imports the run format from packages/server.
FROM oven/bun:1.5 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --filter @jabuti/leaderboard
RUN bun compile apps/leaderboard/src/index.ts --outfile /out/leaderboard

# the compiled binary carries its own runtime
FROM debian:bookworm-slim
COPY --from=build /out/leaderboard /usr/local/bin/leaderboard
# the platform refuses an image whose working directory is /
WORKDIR /app
# the platform runs the image as UID 1000; the persistent disk is mounted over /data
RUN mkdir -p /data && chown 1000:1000 /data
ENV HOST=0.0.0.0 PORT=3002 LEADERBOARD_DB=/data/leaderboard.db TRUST_PROXY=1
EXPOSE 3002
CMD ["leaderboard"]

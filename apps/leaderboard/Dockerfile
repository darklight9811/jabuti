# Built from the repository root: the leaderboard imports the run format from packages/server.
FROM oven/bun:1.5
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production --filter @jabuti/leaderboard
# the platform runs the image as UID 1000; the persistent disk is mounted over /data
RUN mkdir -p /data && chown 1000:1000 /data
ENV HOST=0.0.0.0 PORT=3002 LEADERBOARD_DB=/data/leaderboard.db TRUST_PROXY=1
EXPOSE 3002
CMD ["bun", "apps/leaderboard/src/index.ts"]

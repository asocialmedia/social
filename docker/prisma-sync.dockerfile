# syntax=docker/dockerfile:1

FROM docker.io/oven/bun:1.5.0 AS build
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
COPY patches/ ./patches/
COPY apps/auth/package.json ./apps/auth/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/aggregator/package.json ./packages/aggregator/package.json
COPY packages/auth/package.json ./packages/auth/package.json
COPY packages/config/package.json ./packages/config/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/logger/package.json ./packages/logger/package.json
COPY packages/media/package.json ./packages/media/package.json
COPY packages/messages/package.json ./packages/messages/package.json
COPY packages/next/package.json ./packages/next/package.json
COPY packages/notifications/package.json ./packages/notifications/package.json
COPY packages/protocols/package.json ./packages/protocols/package.json
COPY packages/ui/package.json ./packages/ui/package.json
RUN bun install --ignore-scripts

COPY scripts ./scripts
COPY docker/prisma-marker.sql ./docker/prisma-marker.sql
COPY packages ./packages
RUN bun run --cwd packages/db db:gen

RUN bun build scripts/maintenance/sync-trending-scores.ts \
      --target=bun \
      --outfile /app/dist/sync-scores.js \
      --external msgpackr-extract

# Standalone so the sync image can run the index prebuild itself. Without it
# `prisma db migrate` would build messages_conversationId_id_idx inside its
# transaction and block message writes for the duration; see
# packages/db/src/messages/prebuild-indexes.ts.
RUN bun build packages/db/src/messages/prebuild-indexes.ts \
      --target=bun \
      --outfile /app/dist/prebuild-dm-indexes.js

RUN bun build scripts/maintenance/prisma-checkpoint-upgrade.ts \
      --target=bun \
      --external pg \
      --outfile /app/dist/prisma-checkpoint-upgrade.js

FROM docker.io/oven/bun:1.5.0
LABEL org.opencontainers.image.title="Asocialmedia Prisma Schema Sync" \
      org.opencontainers.image.description="Prisma 8 migration service for the PostgreSQL database" \
      org.opencontainers.image.vendor="Asocialmedia"
WORKDIR /app

COPY docker/prisma-package.json ./package.json
COPY docker/prisma.lock ./bun.lock
RUN bun install --frozen-lockfile

COPY --chown=bun:bun packages/db/prisma ./packages/db/prisma
COPY --from=build /app/packages/db/generated/prisma ./packages/db/generated/prisma
COPY packages/db/prisma.config.ts ./packages/db/prisma.config.ts
COPY --from=build /app/dist/sync-scores.js /app/sync-scores.js
COPY --from=build /app/dist/prebuild-dm-indexes.js /app/prebuild-dm-indexes.js
COPY --from=build /app/dist/prisma-checkpoint-upgrade.js /app/prisma-checkpoint-upgrade.js
COPY docker/prisma-sync.sh /usr/local/bin/prisma-sync.sh
RUN chmod +x /usr/local/bin/prisma-sync.sh
USER bun

ENTRYPOINT ["/usr/local/bin/prisma-sync.sh"]

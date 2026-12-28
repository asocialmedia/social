# syntax=docker/dockerfile:1

FROM docker.io/library/rust:1.100.1-slim-bookworm AS ingest
COPY crates/media-ingest/src/main.rs /ingest.rs
RUN rustc --edition=2024 -O /ingest.rs -o /asm-media-ingest

FROM docker.io/oven/bun:1.5.0 AS build
LABEL org.opencontainers.image.title="Asocialmedia Media Processing" \
      org.opencontainers.image.description="Media pipeline worker: scan, validate, transcode, publish" \
      org.opencontainers.image.vendor="Asocialmedia"
WORKDIR /app
ENV NODE_ENV=production
COPY package.json bun.lock bunfig.toml ./
COPY patches/ ./patches/
COPY packages/ ./packages/
COPY apps/media/ ./apps/media/
RUN bun install --ignore-scripts
RUN bun run --cwd packages/db db:gen
ARG TARGETARCH
RUN bun run ./apps/media/scripts/ensure-c2pa-binary.ts "$TARGETARCH"

FROM docker.io/library/debian:trixie-20261123-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        ffmpeg \
        libgomp1 \
        libstdc++6 \
        netcat-openbsd \
        tesseract-ocr tesseract-ocr-eng \
        tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1001 media \
    && useradd -m -u 1001 -g media media
WORKDIR /app
COPY --from=ingest /asm-media-ingest /usr/local/bin/asm-media-ingest
COPY --from=build /usr/local/bin/bun /usr/local/bin/bun
COPY --from=build --chown=media:media /app/node_modules ./node_modules
COPY --from=build --chown=media:media /app/packages ./packages
COPY --from=build --chown=media:media /app/apps/media ./apps/media
WORKDIR /app/apps/media
USER media
ENV NODE_ENV=production
ENV MEDIA_OCR_ENABLED=1
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:3010/health || exit 1
EXPOSE 3010
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bun", "run", "src/index.ts"]

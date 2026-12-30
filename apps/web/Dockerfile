# syntax=docker/dockerfile:1

FROM docker.io/library/node:26.15.0-trixie-slim AS build
LABEL org.opencontainers.image.title="Asocialmedia Web App" \
      org.opencontainers.image.description="Main web application for Asocialmedia" \
      org.opencontainers.image.vendor="Asocialmedia"
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=docker.io/oven/bun:1.5.0 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY patches/ ./patches/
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
COPY packages/ ./packages/
RUN bun run --cwd packages/db db:gen
COPY apps/web/ ./apps/web/
WORKDIR /app/apps/web
RUN mkdir -p models/discovery && cd models/discovery && \
    node --input-type=module -e 'import {writeFile} from "node:fs/promises"; for (const [file,source] of Object.entries({"model.onnx":"onnx/model_quantized.onnx","tokenizer.json":"tokenizer.json","tokenizer_config.json":"tokenizer_config.json"})) { const response = await fetch("https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/"+source); if (!response.ok) throw new Error(source); await writeFile(file,new Uint8Array(await response.arrayBuffer())); }' && \
    printf '%s\n' 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1  model.onnx' 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0  tokenizer.json' '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3  tokenizer_config.json' | sha256sum -c -
ARG NEXT_PUBLIC_URL
ARG NEXT_PUBLIC_AUTH_URL
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
ARG NEXT_PUBLIC_COMMUNITY_CHAT_ENABLED=true
ENV NEXT_PUBLIC_COMMUNITY_CHAT_ENABLED=${NEXT_PUBLIC_COMMUNITY_CHAT_ENABLED}
ARG SOURCE_REVISION
ENV NEXT_DEPLOYMENT_ID=${SOURCE_REVISION}
RUN test -n "$NEXT_PUBLIC_URL" || (echo "NEXT_PUBLIC_URL build-arg is required" && exit 1)
RUN test -n "$NEXT_PUBLIC_AUTH_URL" || (echo "NEXT_PUBLIC_AUTH_URL build-arg is required" && exit 1)
# Turnstile's site key is public (it ships in the client bundle) but Next inlines
# NEXT_PUBLIC_* at BUILD time, so the arg must be declared and forwarded or the
# signup widget renders its "temporarily unavailable" fallback in production.
RUN test -n "$NEXT_PUBLIC_TURNSTILE_SITE_KEY" || (echo "NEXT_PUBLIC_TURNSTILE_SITE_KEY build-arg is required" && exit 1)
ENV NEXT_PUBLIC_URL=${NEXT_PUBLIC_URL}
ENV NEXT_PUBLIC_AUTH_URL=${NEXT_PUBLIC_AUTH_URL}
ENV NEXT_PUBLIC_TURNSTILE_SITE_KEY=${NEXT_PUBLIC_TURNSTILE_SITE_KEY}
ARG DIRECTORY_PIN_BASE64=
RUN --mount=type=secret,id=next_server_actions_key,required=true \
    set -eu; \
    if [ -n "$DIRECTORY_PIN_BASE64" ]; then \
      NEXT_PUBLIC_ASM_DIRECTORY_KEY="$(printf %s "$DIRECTORY_PIN_BASE64" | base64 -d)"; \
      export NEXT_PUBLIC_ASM_DIRECTORY_KEY NEXT_PUBLIC_SECURE_DELIVERY=pilot; \
    fi; \
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/next_server_actions_key)" \
    node "$(node -p 'require.resolve("next/dist/bin/next")')" build

RUN bun --no-env-file scripts/cache-publisher-issues.ts

FROM docker.io/library/node:26.15.0-trixie-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ca-certificates \
    curl \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1001 nodejs \
    && useradd --uid 1001 --gid nodejs --create-home nextjs
WORKDIR /app
COPY --from=build --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nextjs:nodejs /app/packages ./packages
COPY --from=build --chown=nextjs:nodejs /app/apps/web ./apps/web
ARG SOURCE_REVISION
ENV NEXT_DEPLOYMENT_ID=${SOURCE_REVISION}
WORKDIR /app/apps/web
USER nextjs
EXPOSE 3000
ENV COMMUNITY_CHAT_ENABLED=true
ENV COMMUNITY_CHAT_WRITES_ENABLED=true
ENV PORT=3000
ENV NODE_ENV=production
RUN node scripts/verify-runtime.mjs
HEALTHCHECK --interval=30s --timeout=20s --start-period=45s --retries=3 \
    CMD ["curl", "-fsS", "--max-time", "19", "-o", "/dev/null", "http://127.0.0.1:3000/favicon/favicon-16x16.png"]
CMD ["sh", "-c", "exec node \"$(node -p 'require.resolve(\"next/dist/bin/next\")')\" start"]

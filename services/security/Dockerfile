FROM docker.io/library/rust:1.100.1-slim-bookworm AS build
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends cmake make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY .cargo/config.toml .cargo/config.toml
COPY services services
COPY crates crates
RUN cargo build --locked --release -p asm-relay -p asm-directory -j 2

FROM docker.io/library/debian:bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
ENV ASM_RELAY_PORT=9781 ASM_PRIVATE_TRANSPORT=unix

FROM base AS relay
RUN install -d -m 0700 -o 10001 -g 1001 /data && install -d -m 0750 -o 10001 -g 1001 /run/asm-relay
COPY --from=build /src/.cache/cargo/release/asm-relay /usr/local/bin/
ENV ASM_RELAY_DB=/data/relay.sqlite
USER 10001:1001
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s CMD test "$(curl -sS --max-time 2 --unix-socket /run/asm-relay/service.sock -X POST -o /dev/null -w '%{http_code}' http://localhost/v1)" = 401
ENTRYPOINT ["/usr/local/bin/asm-relay"]

FROM base AS directory
RUN install -d -m 0700 -o 10002 -g 1001 /data && install -d -m 0750 -o 10002 -g 1001 /run/asm-directory
COPY --from=build /src/.cache/cargo/release/asm-directory /usr/local/bin/
ENV ASM_DIRECTORY_PORT=9782 ASM_DIRECTORY_DB=/data/directory.sqlite
USER 10002:1001
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s CMD test "$(curl -sS --max-time 2 --unix-socket /run/asm-relay/service.sock -X POST -o /dev/null -w '%{http_code}' http://localhost/v1)" = 401 && test "$(curl -sS --max-time 2 --unix-socket /run/asm-directory/service.sock -H 'Content-Type: application/json' -d '{"label":"","nonce":""}' -o /dev/null -w '%{http_code}' http://localhost/v1/witness)" = 401
ENTRYPOINT ["/usr/local/bin/asm-directory"]

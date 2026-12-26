ARG BINARY_SOURCE=build
FROM docker.io/library/rust:1.100.1-slim-bookworm AS compiler
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends cmake make nasm g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
RUN rustup show active-toolchain

FROM compiler AS build
COPY services services
COPY crates crates
RUN cargo build --locked --release --bins -p asm-recsys -p asm-scheduler -p asm-classifier -j 4

FROM scratch AS prebuilt
COPY native-bins/ /src/target/release/

FROM ${BINARY_SOURCE} AS binaries

FROM docker.io/library/debian:bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates curl && rm -rf /var/lib/apt/lists/*
ENV BIND_ADDRESS=0.0.0.0
WORKDIR /app
USER 65532:65532
HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=3 CMD curl -fsS "http://127.0.0.1:$PORT/ready" || exit 1
ENTRYPOINT ["/app/service"]

FROM base AS recsys
ENV PORT=3015
COPY --chmod=755 --from=binaries /src/target/release/recsys /app/service

FROM base AS scheduler
ENV PORT=3016
COPY --chmod=755 --from=binaries /src/target/release/scheduler /app/service

FROM base AS model
WORKDIR /tmp
RUN curl --fail --location --retry 3 -o model.onnx https://huggingface.co/OwenElliott/image-safety-classifier-xs/resolve/54f4560bd9c5ee92d45dc30418a8f8680e80de6d/onnx/image-safety-classifier-xs.onnx && echo '8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689  model.onnx' | sha256sum -c -
RUN curl --fail --location --retry 3 -o ort.tgz https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-1.30.0.tgz && \
    test "$(sha512sum ort.tgz | cut -d' ' -f1)" = "$(echo 'twhs1C2C/BFkz1yc5OY0KIU2GUq6DURO7hD4bx5Q2Qy3nAMJwRXW8xU3NVczE29VA9lolLOYepoD8fjTGOfIqw==' | base64 -d | od -An -tx1 -v | tr -d ' \n')" && \
    case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) exit 1 ;; esac && \
    tar -xzOf ort.tgz "package/bin/napi-v6/linux/$arch/libonnxruntime.so.1" > libonnxruntime.so.1

FROM base AS classifier
ENV PORT=3014 CLASSIFIER_MODEL_PATH=/app/model.onnx ORT_DYLIB_PATH=/app/libonnxruntime.so.1
COPY --from=model /tmp/model.onnx /tmp/libonnxruntime.so.1 /app/
COPY --chmod=755 --from=binaries /src/target/release/classifier /app/service

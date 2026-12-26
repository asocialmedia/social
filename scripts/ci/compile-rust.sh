#!/usr/bin/env bash
set -euo pipefail

packages=()
for service in "$@"; do
  case "$service" in
    classifier|scheduler|recsys) packages+=(-p "asm-$service") ;;
    *) exit 2 ;;
  esac
done
(( ${#packages[@]} > 0 )) || exit 2

cache="$PWD/.cache/native-rust"
mkdir -p "$cache"/{registry,target} native-bins
docker build -f services/classifier/Dockerfile --target compiler -t asm-native-compiler .
docker run --rm \
  -v "$PWD/services:/src/services:ro" -v "$PWD/crates:/src/crates:ro" \
  -v "$cache/registry:/usr/local/cargo/registry" -v "$cache/target:/src/target" \
  asm-native-compiler cargo build --release --locked --bins "${packages[@]}"
for service in "$@"; do
  install -m 755 "$cache/target/release/$service" "native-bins/$service"
done

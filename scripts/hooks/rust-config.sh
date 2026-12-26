set -euo pipefail

if ! command -v taplo >/dev/null || ! command -v bacon >/dev/null; then
  if command -v nix >/dev/null && [[ ${1:-} != --nix ]]; then
    exec nix shell nixpkgs#taplo nixpkgs#bacon --command bash "$0" --nix
  fi
  echo "Install Taplo and Bacon or enter the project development shell." >&2
  exit 1
fi

taplo fmt --config config/rust/taplo.toml --check
taplo lint --config config/rust/taplo.toml
bacon --config-toml "$(cat config/rust/bacon.toml)" --list-jobs >/dev/null

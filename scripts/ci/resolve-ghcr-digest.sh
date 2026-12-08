#!/usr/bin/env bash
# Resolves a GHCR image tag to its immutable @sha256 digest.
#
# Usage: resolve-ghcr-digest.sh <owner/image> [tag]
# Optional env: GHCR_USERNAME, GHCR_TOKEN, GHCR_ORIGIN, GITHUB_OUTPUT
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./dokploy-api.sh
. "${SCRIPT_DIR}/dokploy-api.sh"

raw_repo="${1:?usage: resolve-ghcr-digest.sh <owner/image> [tag]}"
tag="${2:-latest}"
repo=$(printf '%s' "${raw_repo}" | tr '[:upper:]' '[:lower:]')

if ! printf '%s' "${repo}" | grep -Eq '^[a-z0-9._-]+/[a-z0-9._-]+$'; then
  echo "Invalid GHCR repository '${raw_repo}'; expected <owner>/<image>." >&2
  exit 2
fi

if ! printf '%s' "${tag}" | grep -Eq '^[A-Za-z0-9._-]+$'; then
  echo "Invalid image tag '${tag}'." >&2
  exit 2
fi

origin="$(dokploy_base_url "${GHCR_ORIGIN:-https://ghcr.io}")"
token_args=(
  --fail-with-body
  --retry 3
  --retry-delay 2
  --retry-connrefused
  "${origin}/token?scope=repository:${repo}:pull"
)
if [ -n "${GHCR_USERNAME:-}" ] && [ -n "${GHCR_TOKEN:-}" ]; then
  token_args=(-u "${GHCR_USERNAME}:${GHCR_TOKEN}" "${token_args[@]}")
fi

token_response=$(dokploy_curl -sS "${token_args[@]}")
token=$(printf '%s' "${token_response}" | jq -er '.token | select(type == "string" and length > 0)')

headers=$(dokploy_curl -sS -D - -o /dev/null \
  --fail-with-body \
  --head \
  --retry 3 \
  --retry-delay 2 \
  --retry-connrefused \
  -H "Authorization: Bearer ${token}" \
  -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
  "${origin}/v2/${repo}/manifests/${tag}")

digest=$(printf '%s\n' "${headers}" \
  | awk 'tolower($1) == "docker-content-digest:" { gsub(/\r/, "", $2); print $2; exit }')

pinned="ghcr.io/${repo}@${digest}"
dokploy_validate_pinned_image "${pinned}" "ghcr.io/${repo}"

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  {
    echo "digest=${digest}"
    echo "docker_image=${pinned}"
  } >>"${GITHUB_OUTPUT}"
fi

printf '%s\n' "${pinned}"

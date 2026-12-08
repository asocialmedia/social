#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "${SCRIPT_DIR}/dokploy-api.sh"

if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--check" ]; }; then
  echo "Usage: deploy-classifier.sh [--check]" >&2
  exit 2
fi

for variable in DOKPLOY_API_URL DOKPLOY_API_TOKEN DOKPLOY_APP_ID; do
  if [ -z "${!variable:-}" ]; then
    echo "Classifier deployment requires ${variable}." >&2
    exit 1
  fi
done

if [ -n "${DOKPLOY_DOCKER_IMAGE:-}" ]; then
  dokploy_validate_pinned_image "${DOKPLOY_DOCKER_IMAGE}" "ghcr.io/asocialmedia/asm-classifier"
fi

API_URL="$(dokploy_base_url "${DOKPLOY_API_URL}")"
APPLICATION=$(dokploy_api_request --get "${API_URL}/api/application.one" \
  --data-urlencode "applicationId=${DOKPLOY_APP_ID}" \
  -H "x-api-key: ${DOKPLOY_API_TOKEN}")

if ! jq -e --arg id "${DOKPLOY_APP_ID}" \
  '.applicationId == $id and .sourceType == "docker" and (.dockerImage | type == "string" and test("^ghcr\\.io/asocialmedia/asm-classifier(?:@sha256:[0-9a-f]{64}|:[A-Za-z0-9._-]+)$"))' \
  <<<"${APPLICATION}" >/dev/null; then
  echo "Classifier target must pull ghcr.io/asocialmedia/asm-classifier." >&2
  exit 1
fi

if [ "${1:-}" = "--check" ]; then
  echo "Classifier credentials and image target verified; no deployment triggered."
  exit 0
fi

bash "${SCRIPT_DIR}/dokploy-deploy.sh"

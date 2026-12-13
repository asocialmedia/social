#!/usr/bin/env bash
set -euo pipefail

: "${IMAGE_APP:?Image app is required}"
: "${IMAGE_REPOSITORY:?Image repository is required}"
: "${IMAGE_TAGS:?Image tags are required}"
: "${GITHUB_OUTPUT:?GitHub Actions output path is required}"

amd64_digest=$(<platform-digests/"${IMAGE_APP}-amd64.digest")
arm64_digest=$(<platform-digests/"${IMAGE_APP}-arm64.digest")
digest_pattern='^sha256:[0-9a-f]{64}$'

if [[ ! $amd64_digest =~ $digest_pattern || ! $arm64_digest =~ $digest_pattern || $amd64_digest == "$arm64_digest" ]]; then
  echo "Expected a distinct image digest for each architecture" >&2
  exit 1
fi

tags=()
while IFS= read -r tag; do
  tags+=(--tag "$tag")
done <<< "$IMAGE_TAGS"

metadata=$(mktemp)
trap 'rm -f "$metadata"' EXIT
docker buildx imagetools create --metadata-file "$metadata" "${tags[@]}" \
  "$IMAGE_REPOSITORY@$amd64_digest" "$IMAGE_REPOSITORY@$arm64_digest"

digest=$(jq -er '.["containerimage.descriptor"].digest' "$metadata")
if [[ ! $digest =~ $digest_pattern ]]; then
  echo "Buildx did not publish a valid image index digest" >&2
  exit 1
fi
docker buildx imagetools inspect --raw "$IMAGE_REPOSITORY@$digest" |
  jq -e '[.manifests[].platform | select(.os == "linux") | .architecture] | sort == ["amd64", "arm64"]' >/dev/null
printf 'digest=%s\n' "$digest" >> "$GITHUB_OUTPUT"

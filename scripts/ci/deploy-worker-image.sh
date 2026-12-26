set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
source "$dir/dokploy-api.sh"

case "${WORKER_SERVICE:-}" in
  scheduler|recsys|media|web) ;;
  *) echo "Unknown worker" >&2; exit 1 ;;
esac
if [[ -z ${DOKPLOY_APP_ID:-} ]]; then
  echo "::notice::No $WORKER_SERVICE application configured on this host"
  exit 0
fi
: "${DOKPLOY_API_URL:?}" "${DOKPLOY_API_TOKEN:?}" "${DOKPLOY_DOCKER_IMAGE:?}"
repo="ghcr.io/asocialmedia/asm-$WORKER_SERVICE"
dokploy_validate_pinned_image "$DOKPLOY_DOCKER_IMAGE" "$repo"
url=$(dokploy_base_url "$DOKPLOY_API_URL")
app=$(dokploy_api_request --get "$url/api/application.one" --data-urlencode "applicationId=$DOKPLOY_APP_ID" -H "x-api-key: $DOKPLOY_API_TOKEN")
previous=$repo
if [[ "$WORKER_SERVICE" == media ]]; then
  previous=ghcr.io/asocialmedia/asm-media-processing
fi
jq -e --arg old "$previous" --arg id "$DOKPLOY_APP_ID" --arg repo "$repo" '
  .applicationId == $id and .sourceType == "docker" and
  ($repo != "ghcr.io/asocialmedia/asm-web" or (.name == "ASM Web Standby" and .domains == [])) and
  (.dockerImage | startswith($repo + ":") or startswith($repo + "@sha256:") or startswith($old + ":") or startswith($old + "@sha256:"))
' <<<"$app" >/dev/null || { echo "Wrong worker target" >&2; exit 1; }
if [[ ${1:-} != --check ]]; then
  bash "$dir/dokploy-deploy.sh"
fi

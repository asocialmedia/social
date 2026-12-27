set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
source "$dir/dokploy-api.sh"
: "${RELAY_APP_ID:?}" "${DIRECTORY_APP_ID:?}" "${DOKPLOY_API_TOKEN:?}"
url=$(dokploy_base_url "${DOKPLOY_API_URL:?}")
[[ "$url" == https://linode.przknv.cc && "$RELAY_APP_ID" != "$DIRECTORY_APP_ID" ]] || exit 1
release() {
  local service=$1 id=$2 digest=$3 image app previous status attempt
  image="ghcr.io/asocialmedia/asm-$service@$digest"
  dokploy_validate_pinned_image "$image" "ghcr.io/asocialmedia/asm-$service"
  app=$(dokploy_api_request --get "$url/api/application.one" --data-urlencode "applicationId=$id" -H "x-api-key: $DOKPLOY_API_TOKEN")
  jq -e --arg service "$service" --arg id "$id" --arg name "ASM ${service^}" --arg repo "ghcr.io/asocialmedia/asm-$service" '
    .applicationId == $id and .name == $name and .sourceType == "docker" and
    .serverId == null and .replicas == 1 and .domains == [] and .ports == [] and
    (.dockerImage | startswith($repo + ":") or startswith($repo + "@sha256:")) and
    any(.mounts[]; .type == "volume" and .mountPath == "/data" and .volumeName == ("asm-private-" + $service + "-data-v1")) and
    any(.mounts[]; .type == "volume" and .mountPath == "/run/asm-relay" and .volumeName == "asm-private-relay-ipc-v1") and
    ($service == "relay" or any(.mounts[]; .type == "volume" and .mountPath == "/run/asm-directory" and .volumeName == "asm-private-directory-ipc-v1")) and
    (.env | split("\n") | index("ASM_PRIVATE_TRANSPORT=unix") != null)
  ' <<<"$app" >/dev/null || { echo "Invalid private delivery target" >&2; exit 1; }
  if [[ "$4" == deploy ]]; then
    previous=$(jq -c '[.deployments[].deploymentId]' <<<"$app")
    DOKPLOY_APP_ID="$id" DOKPLOY_DOCKER_IMAGE="$image" bash "$dir/dokploy-deploy.sh" >/dev/null
    for attempt in {1..60}; do
      sleep 5
      app=$(dokploy_api_request --get "$url/api/application.one" --data-urlencode "applicationId=$id" -H "x-api-key: $DOKPLOY_API_TOKEN")
      status=$(jq -r --arg image "$image" --argjson previous "$previous" '
        if .dockerImage != $image then "superseded" else
          [.deployments[] | select(.deploymentId as $d | $previous | index($d) == null)] | max_by(.createdAt) | .status
        end' <<<"$app")
      case "$status" in
        done) echo "$service deployment completed"; return 0 ;;
        error|failed|superseded) echo "$service deployment failed" >&2; return 1 ;;
      esac
    done
    echo "$service deployment timed out" >&2
    return 1
  fi
}
for phase in check deploy; do
  if [[ "$phase" == deploy && ${1:-} == --check ]]; then exit 0; fi
  release relay "$RELAY_APP_ID" "${RELAY_DIGEST:?}" "$phase"
  release directory "$DIRECTORY_APP_ID" "${DIRECTORY_DIGEST:?}" "$phase"
done

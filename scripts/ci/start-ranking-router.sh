set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
source "$dir/dokploy-api.sh"
[[ -n ${DOKPLOY_APP_ID:-} ]] || exit 0
: "${DOKPLOY_API_TOKEN:?}" "${DOKPLOY_API_URL:?}"
url=$(dokploy_base_url "$DOKPLOY_API_URL")
app=$(dokploy_api_request --get "$url/api/application.one" --data-urlencode "applicationId=$DOKPLOY_APP_ID" -H "x-api-key: $DOKPLOY_API_TOKEN")
jq -e --arg id "$DOKPLOY_APP_ID" '
  .applicationId == $id and .sourceType == "docker" and
  (.appName | test("^asm-scheduler-router-beta-[a-z0-9]{6}$")) and
  (.dockerImage | test("^docker.io/library/haproxy@sha256:[a-f0-9]{64}$")) and
  .domains == [] and .ports == []
' <<<"$app" >/dev/null || { echo "Unexpected scheduler router target" >&2; exit 1; }
[[ ${1:-} != --check ]] || exit 0
case "$(jq -r .applicationStatus <<<"$app")" in
  done|running) exit 0 ;;
  idle) DOKPLOY_DOCKER_IMAGE="" bash "$dir/dokploy-deploy.sh" ;;
  *) echo "Inspect the scheduler router in Dokploy before retrying" >&2; exit 1 ;;
esac

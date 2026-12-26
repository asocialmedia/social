set -euo pipefail
umask 077
binary=${1:?Provide the path to the recsys binary}
: "${RECSYS_API_TOKEN_FILE:?Provide a scoped token file}"
credentials=("RECSYS_API_TOKEN_FILE=$RECSYS_API_TOKEN_FILE")
if [[ -n ${RECSYS_API_TOKEN_PREVIOUS_FILE:-} ]]; then
  : "${RECSYS_API_TOKEN_PREVIOUS_UNTIL:?Provide a rotation deadline}"
  credentials+=("RECSYS_API_TOKEN_PREVIOUS_FILE=$RECSYS_API_TOKEN_PREVIOUS_FILE" "RECSYS_API_TOKEN_PREVIOUS_UNTIL=$RECSYS_API_TOKEN_PREVIOUS_UNTIL")
fi
exec env -i BIND_ADDRESS=127.0.0.1 PORT="${PORT:-3015}" RECSYS_THREADS="${RECSYS_THREADS:-1}" OTEL_SDK_DISABLED=true "${credentials[@]}" "$binary"

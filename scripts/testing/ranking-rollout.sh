set -euo pipefail
umask 077
dir=$(mktemp -d)
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
  rm -rf -- "$dir"
}
trap cleanup EXIT
read -r STABLE_PORT CANDIDATE_PORT ROLLOUT_PORT < <(python3 - <<'PY'
import socket
sockets=[socket.socket() for _ in range(3)]
for item in sockets: item.bind(("127.0.0.1",0))
print(*(item.getsockname()[1] for item in sockets))
PY
)
export STABLE_PORT CANDIDATE_PORT ROLLOUT_PORT ROLLOUT_SOCKET="$dir/socket" ROLLOUT_TOKEN_FILE="$dir/current"
export ROLLOUT_INTERVAL_SECONDS=.1 ROLLOUT_SAMPLES=3
openssl rand -hex 32 >"$dir/current"
openssl rand -hex 32 >"$dir/prior"
worker=${RECSYS_BINARY:-.cache/cargo/debug/recsys}
test -x "$worker"
for port in "$STABLE_PORT" "$CANDIDATE_PORT"; do
  DATABASE_URL=forbidden ASMOB_ROOT_PASSWORD=forbidden NEXTAUTH_SECRET=forbidden PORT="$port" RECSYS_API_TOKEN_FILE="$dir/current" RECSYS_API_TOKEN_PREVIOUS_FILE="$dir/prior" RECSYS_API_TOKEN_PREVIOUS_UNTIL="$(($(date +%s)+60))" bash scripts/security/run-ranking-worker.sh "$worker" >"$dir/worker-$port" 2>&1 &
  pids+=("$!")
done
haproxy -db -f services/security/ranking-rollout.cfg &
pids+=("$!")
for ((i=0;i<50;i++)); do
  if [[ -S $ROLLOUT_SOCKET ]] && curl -fsS --noproxy '*' "http://127.0.0.1:$CANDIDATE_PORT/ready" >/dev/null; then break; fi
  sleep .1
done
[[ $i -lt 50 ]]
for pid in "${pids[0]}" "${pids[1]}"; do
  if grep -aq forbidden "/proc/$pid/environ"; then exit 1; fi
done
probe() {
  printf 'Authorization: Bearer %s\n' "$(cat "$dir/$1")" | curl --noproxy '*' --max-time 2 -sS -o /dev/null -w '%{http_code}' -H @- -H 'content-type: application/json' --data '{"config":{"pageSize":1},"rows":[[1,[],[]]]}' "http://127.0.0.1:$ROLLOUT_PORT/$2"
}
[[ $(probe prior v1/rank) == 200 ]]
[[ $(probe current v1/rank) == 200 ]]
[[ $(probe current v1/other) == 403 ]]
python3 scripts/security/ranking-rollout.py
python3 scripts/security/ranking-rollout.py --rollback
python3 scripts/security/ranking-rollout.py >"$dir/rollout" 2>&1 &
controller=$!
pids+=("$controller")
for ((i=0;i<60;i++)); do
  if grep -q 'weight 25%' "$dir/rollout"; then break; fi
  sleep .05
done
[[ $i -lt 60 ]]
kill "${pids[1]}"
if wait "$controller"; then exit 1; fi
grep -q 'weight 0%' "$dir/rollout"
for ((i=0;i<10;i++)); do [[ $(probe current v1/rank) == 200 ]]; done
echo "Ranking rollback and overlap checks passed"

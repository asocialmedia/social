set -euo pipefail
TOKEN="$(openssl rand -hex 32)"
export TOKEN
export CLASSIFIER_API_TOKEN="$TOKEN" RECSYS_API_TOKEN="$TOKEN" SCHEDULER_API_TOKEN="$TOKEN" SCHEDULER_CLASSIFIER_TOKEN="$TOKEN"
export CLASSIFIER_WORKERS=http://127.0.0.1:19114 RECSYS_WORKERS=http://127.0.0.1:19999,http://127.0.0.1:19115
export PREPARE_WORKERS=http://127.0.0.1:19118,http://127.0.0.1:19115 PREPARE_API_TOKEN="$TOKEN"
export READER_WORKERS=http://127.0.0.1:19117 READER_API_TOKEN="reader-$TOKEN" SCHEDULER_READER_TOKEN="gateway-$TOKEN"
export REDIS_URL="redis://127.0.0.1:${ASM_SMOKE_REDIS_PORT:-6379}" BIND_ADDRESS=127.0.0.1
export ORT_DYLIB_PATH="$PWD/node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1"
export CLASSIFIER_MODEL_PATH="$PWD/services/classifier/model.onnx"
if [[ ${ASM_SMOKE_OTEL:-0} != 1 ]]; then export OTEL_SDK_DISABLED=true; fi
if ! bun --no-env-file -e '
  import { model } from "./services/classifier/scripts/model";
  const file = Bun.file(process.env.CLASSIFIER_MODEL_PATH);
  const digest = new Bun.CryptoHasher("sha256");
  if (!(await file.exists()) || file.size !== model.bytes ||
      digest.update(await file.arrayBuffer()).digest("hex") !== model.sha256) {
    process.exit(1);
  }
'; then
  bun run --cwd services/classifier model:download
fi
cargo build --locked --release --bins
target_dir=$(cargo metadata --no-deps --format-version 1 --locked | bun --no-env-file -e 'console.log((await Bun.stdin.json()).target_directory)')
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait
}
trap cleanup EXIT
for service in classifier recsys scheduler; do
  PORT=$((19114+${#pids[@]})) "$target_dir/release/$service" &
  pids+=("$!")
done
PORT=19118 "$target_dir/release/recsys" &
temporary=$!
pids+=("$temporary")
for port in 19114 19115 19116 19118; do
  curl --retry 15 --retry-connrefused --retry-delay 1 -fsS "http://127.0.0.1:$port/ready"
done
PORT=19116 bun --no-env-file packages/db/scripts/verify-workers.ts
bun --no-env-file apps/web/scripts/verify-external-ranking.ts

kill -TERM "$temporary"
wait "$temporary"
unset 'pids[3]'
PORT=19116 bun --no-env-file services/bench/reassign.ts

restart_started=$SECONDS
kill -TERM "${pids[2]}"
wait "${pids[2]}"
unset 'pids[2]'
PORT=19116 "$target_dir/release/scheduler" &
pids[2]=$!
curl --retry 15 --retry-connrefused --retry-delay 1 -fsS "http://127.0.0.1:19116/ready"
PORT=19116 bun --no-env-file services/bench/reassign.ts restart
bun --no-env-file apps/web/scripts/verify-external-ranking.ts
restart_elapsed=$((SECONDS-restart_started))
printf 'Verified mixed ranking after scheduler restart without the temporary worker in %ds\n' "$restart_elapsed"
(( restart_elapsed < 30 ))

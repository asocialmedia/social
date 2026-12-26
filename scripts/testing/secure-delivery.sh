set -euo pipefail
: "${ASM_TEST_CONTAINERS:?Use an isolated test database and Redis instance}"
[[ "$ASM_TEST_CONTAINERS" == 1 ]]
umask 077
cargo build --locked -p asm-relay
directory=$(mktemp -d)
export ASM_RELAY_DB="$directory/relay.sqlite"
unset ASM_RELAY_TOKEN ASM_RELAY_TOKEN_PREVIOUS ASM_RELAY_TOKEN_PREVIOUS_FILE ASM_RELAY_TOKEN_PREVIOUS_UNTIL
unset ASM_RELAY_ERASURE_TOKEN ASM_RELAY_ERASURE_TOKEN_FILE ASM_RELAY_ERASURE_TOKEN_PREVIOUS ASM_RELAY_ERASURE_TOKEN_PREVIOUS_FILE ASM_RELAY_ERASURE_TOKEN_PREVIOUS_UNTIL
openssl rand -hex 32 >"$directory/erasure"
export ASM_RELAY_TOKEN_FILE="$directory/token" ASM_RELAY_PORT=0 ASM_RELAY_TEST=1
openssl rand -hex 32 >"$ASM_RELAY_TOKEN_FILE"
ASM_RELAY_ERASURE_TOKEN_FILE="$directory/erasure" .cache/cargo/debug/asm-relay >"$directory/address" &
relay_pid=$!
trap 'kill "$relay_pid" 2>/dev/null || true; wait "$relay_pid" || true; rm -rf "$directory"' EXIT
for attempt in {1..100}; do
  if [[ -s "$directory/address" ]]; then break; fi
  kill -0 "$relay_pid"
  sleep 0.05
done
read -r address <"$directory/address"
export ASM_RELAY_PORT="${address##*:}"
bun test --env-file=.env.test --isolate --timeout=30000 'apps/web/src/app/api/messages/conversations/[id]/secure/route.integration.test.ts'
ASM_RELAY_ERASURE_TOKEN_FILE="$directory/erasure" bun test --env-file=.env.test --isolate --timeout=30000 packages/db/src/users/account-deletion.integration.test.ts packages/db/src/users/relay-erasure.integration.test.ts
bun test --env-file=.env.test --isolate --timeout=30000 apps/web/src/app/api/users/account-deletion/route.integration.test.ts

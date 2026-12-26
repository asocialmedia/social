set -euo pipefail
: "${ASM_TEST_CONTAINERS:?Use an isolated test database and Redis instance}"
[[ "$ASM_TEST_CONTAINERS" == 1 ]]
umask 077
unset ASM_DIRECTORY_PORT ASM_DIRECTORY_TOKEN ASM_DIRECTORY_TOKEN_FILE NEXT_PUBLIC_ASM_DIRECTORY_KEY
unset ASM_RELAY_JOURNAL_TOKEN ASM_RELAY_JOURNAL_TOKEN_FILE
cargo build --locked -p asm-relay
directory=$(mktemp -d)
export ASM_RELAY_DB="$directory/relay.sqlite"
unset ASM_RELAY_TOKEN ASM_RELAY_TOKEN_PREVIOUS ASM_RELAY_TOKEN_PREVIOUS_FILE ASM_RELAY_TOKEN_PREVIOUS_UNTIL
unset ASM_RELAY_ERASURE_TOKEN ASM_RELAY_ERASURE_TOKEN_FILE ASM_RELAY_ERASURE_TOKEN_PREVIOUS ASM_RELAY_ERASURE_TOKEN_PREVIOUS_FILE ASM_RELAY_ERASURE_TOKEN_PREVIOUS_UNTIL
openssl rand -hex 32 >"$directory/erasure"
export ASM_RELAY_TOKEN_FILE="$directory/token" ASM_RELAY_PORT=0 ASM_RELAY_TEST=1
openssl rand -hex 32 >"$ASM_RELAY_TOKEN_FILE"
if [[ "${ASM_TEST_WITNESS:-0}" == 1 ]]; then
  cargo build --locked -p asm-directory
  openssl rand -hex 32 >"$directory/journal"
  export ASM_RELAY_JOURNAL_TOKEN_FILE="$directory/journal"
fi
ASM_RELAY_ERASURE_TOKEN_FILE="$directory/erasure" .cache/cargo/debug/asm-relay >"$directory/address" &
relay_pid=$!
cleanup_services() {
  if [[ -n "${witness_pid:-}" ]]; then
    kill "$witness_pid" 2>/dev/null || true
    wait "$witness_pid" || true
  fi
  kill "$relay_pid" 2>/dev/null || true
  wait "$relay_pid" || true
  rm -rf "$directory"
}
witness_pid=""
trap cleanup_services EXIT
for attempt in {1..100}; do
  if [[ -s "$directory/address" ]]; then break; fi
  kill -0 "$relay_pid"
  sleep 0.05
done
read -r address <"$directory/address"
export ASM_RELAY_PORT="${address##*:}"
if [[ "${ASM_TEST_WITNESS:-0}" == 1 ]]; then
  openssl rand -hex 32 >"$directory/vrf"
  openssl rand -hex 32 >"$directory/lookup"
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$directory/sign.pem"
  export ASM_DIRECTORY_TOKEN_FILE="$directory/lookup"
  NEXT_PUBLIC_ASM_DIRECTORY_KEY=$(node -e 'console.log(JSON.stringify(require("node:crypto").createPublicKey(require("node:fs").readFileSync(process.argv[1])).export({format:"jwk"})))' "$directory/sign.pem")
  export NEXT_PUBLIC_ASM_DIRECTORY_KEY
  env -u ASM_RELAY_TOKEN_FILE ASM_DIRECTORY_VRF_FILE="$directory/vrf" ASM_DIRECTORY_DB="$directory/directory.sqlite" ASM_DIRECTORY_SIGNING_KEY_FILE="$directory/sign.pem" ASM_DIRECTORY_PORT=0 .cache/cargo/debug/asm-directory >"$directory/witness" &
  witness_pid=$!
  unset ASM_RELAY_JOURNAL_TOKEN_FILE
  for attempt in {1..100}; do
    if [[ -s "$directory/witness" ]]; then break; fi
    kill -0 "$witness_pid"
    sleep 0.05
  done
  read -r address <"$directory/witness"
  export ASM_DIRECTORY_PORT="${address##*:}"
fi
bun test --env-file=.env.test --isolate --timeout=30000 'apps/web/src/app/api/messages/conversations/[id]/secure/route.integration.test.ts'
ASM_RELAY_ERASURE_TOKEN_FILE="$directory/erasure" bun test --env-file=.env.test --isolate --timeout=30000 packages/db/src/users/account-deletion.integration.test.ts packages/db/src/users/relay-erasure.integration.test.ts
bun test --env-file=.env.test --isolate --timeout=30000 apps/web/src/app/api/users/account-deletion/route.integration.test.ts
if [[ "${ASM_TEST_PILOT:-0}" == 1 ]]; then
  [[ "${ASM_TEST_WITNESS:-0}" == 1 ]]
  export NEXT_PUBLIC_SECURE_DELIVERY=pilot NEXT_TELEMETRY_DISABLED=1
  NODE_ENV=production bun --env-file=.env.test -e '
    const build = Bun.spawn(["node","../../node_modules/next/dist/bin/next","build"], {
      cwd: "apps/web", stdout: "inherit", stderr: "inherit", env: process.env
    });
    process.exitCode = await build.exited;
  '
  bun --env-file=.env.test apps/web/scripts/verify-delivery-pilot.ts
  bun --env-file=.env.test apps/web/scripts/verify-delivery-pilot.ts --dm-and-den
fi

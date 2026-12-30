set -euo pipefail

run_id="asm-migration-$(openssl rand -hex 8)"
image="localhost/$run_id"
database="$run_id-db"
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 32)
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@$database:5432/postgres"

cleanup() {
  docker rm -fv "$database" >/dev/null 2>&1 || true
  docker network rm "$run_id" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker build -f docker/prisma-sync.dockerfile -t "$image" .
docker run --rm --network none --entrypoint sh "$image" -ec '
  test "$(id -u)" -ne 0
  test -w /app/packages/db/prisma/migrations/app
  test ! -w /usr/local/bin/prisma-sync.sh
'
docker network create --internal "$run_id" >/dev/null
docker run -d --network "$run_id" --name "$database" -e POSTGRES_PASSWORD \
  postgres:19.0 -c shared_preload_libraries=pg_stat_statements >/dev/null
for attempt in {1..60}; do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then
    break
  fi
  if [[ "$attempt" == 60 ]]; then
    echo "Disposable PostgreSQL did not start" >&2
    exit 1
  fi
  sleep 1
done
docker exec -i "$database" psql -X -v ON_ERROR_STOP=1 -U postgres <.github/sql/test-database.sql

for expected in "recomputing trending scores" "No migration applied"; do
  report=$(docker run --rm --network "$run_id" -e DATABASE_URL "$image")
  printf '%s\n' "$report"
  grep -Fq "$expected" <<<"$report"
  grep -Fq 'PRISMA_SYNC_OK:' <<<"$report"
done

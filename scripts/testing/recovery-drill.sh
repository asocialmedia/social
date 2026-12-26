set -euo pipefail
umask 077
for tool in pg_ctl initdb pg_basebackup pg_verifybackup psql redis-server redis-cli bun openssl; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done
dir=$(mktemp -d)
pids=()
cleanup() {
  for pg in "$dir/source" "$dir/standby"; do
    if [[ -f "$pg/postmaster.pid" ]]; then pg_ctl -D "$pg" -m fast -w stop; fi
  done
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
  rm -rf -- "$dir"
}
trap cleanup EXIT
read -r source standby queue replica < <(bun --no-env-file -e 'const servers=Array.from({length:4},()=>Bun.serve({hostname:"127.0.0.1",port:0,fetch:()=>new Response()}));console.log(servers.map(s=>s.port).join(" ")); for(const s of servers)s.stop(true)')
unset PGHOSTADDR PGSERVICE PGOPTIONS PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE REDISCLI_AUTH
export PGHOST=127.0.0.1 PGUSER=postgres PGDATABASE=postgres PGCONNECT_TIMEOUT=2
openssl rand -hex 32 > "$dir/password"
export PGPASSWORD=$(cat "$dir/password")
initdb --username=postgres -D "$dir/source" -A scram-sha-256 --pwfile="$dir/password" --locale=C --encoding=UTF8 >/dev/null
start_pg() {
  pg_ctl -D "$dir/$1" -o "-h 127.0.0.1 -k $dir -p $2 -c shared_preload_libraries=pg_stat_statements" -l "$dir/$1.log" -w start
}
sql() {
  psql -XAtq -v ON_ERROR_STOP=1 -p "$1" -c "$2"
}
start_pg source "$source"
sql "$source" 'CREATE TABLE recovery_probe(id int primary key)'
[[ $(sql "$source" 'SHOW server_version_num') == 19???? ]]
sql "$source" 'CREATE EXTENSION pg_stat_statements'
sql "$source" 'PREPARE probe(int) AS SELECT * FROM recovery_probe WHERE id=$1; SET plan_cache_mode=force_generic_plan; EXECUTE probe(1); SET plan_cache_mode=force_custom_plan; EXECUTE probe(2)'
[[ $(sql "$source" 'SELECT count(*) FROM pg_stat_statements WHERE generic_plan_calls>0 AND custom_plan_calls>0') -ge 1 ]]
psql -Xq -p "$source" -v ON_ERROR_STOP=1 -f scripts/maintenance/sql/pg19-plan-cost.sql >/dev/null
echo "Verified PostgreSQL 19 generic and custom plan counters"
pg_basebackup -c fast -p "$source" -D "$dir/standby" -X stream -R
pg_verifybackup "$dir/standby"
start_pg standby "$standby"
sql "$source" 'INSERT INTO recovery_probe VALUES(1)'
for ((i=0;i<100;i++)); do
  if [[ $(sql "$standby" 'SELECT count(*) FROM recovery_probe') == 1 ]]; then break; fi
  sleep .1
done
[[ $(sql "$standby" 'SELECT count(*) FROM recovery_probe') == 1 ]]
pg_ctl -D "$dir/source" -m fast -w stop
pg_ctl -D "$dir/standby" -w promote
sql "$standby" 'INSERT INTO recovery_probe VALUES(2)'
[[ $(sql "$standby" 'SELECT count(*) FROM recovery_probe') == 2 ]]
echo "Verified PostgreSQL backup, streamed write and fenced promotion"
export REDISCLI_AUTH=$(openssl rand -hex 32)
start_redis() {
  mkdir "$dir/$1"
  printf 'requirepass %s\nmasterauth %s\n' "$REDISCLI_AUTH" "$REDISCLI_AUTH" > "$dir/$1.conf"
  redis-server "$dir/$1.conf" --port "$2" --bind 127.0.0.1 --dir "$dir/$1" --appendonly yes --repl-diskless-sync-delay 0 > "$dir/$1.log" 2>&1 &
  pids+=("$!")
  for ((i=0;i<100;i++)); do
    if [[ $(redis-cli -p "$2" ping 2>/dev/null) == PONG ]]; then return; fi
    sleep .05
  done
  exit 1
}
start_redis queue "$queue"
start_redis replica "$replica"
[[ $(redis-cli -p "$replica" replicaof 127.0.0.1 "$queue") == OK ]]
for ((i=0;i<100;i++)); do
  if redis-cli -p "$replica" info replication | grep -q 'master_link_status:up'; then break; fi
  sleep .05
done
[[ $(redis-cli -p "$queue" set recovery:probe ready) == OK ]]
for ((i=0;i<100;i++)); do
  if [[ $(redis-cli -p "$replica" get recovery:probe) == ready ]]; then break; fi
  sleep .05
done
[[ $(redis-cli -p "$replica" get recovery:probe) == ready ]]
redis-cli -p "$queue" shutdown nosave
wait "${pids[0]}"
pids=("${pids[1]}")
[[ $(redis-cli -p "$replica" replicaof no one) == OK ]]
[[ $(redis-cli -p "$replica" getdel recovery:probe) == ready ]]
echo "Verified Redis replication, fencing and writable promotion"
export PROTOCOLS_TEST_REDIS_URL="redis://:$REDISCLI_AUTH@127.0.0.1:$replica" ASM_TEST_CONTAINERS=1
bun test --env-file=.env.test apps/protocols/src/ingestion/checkpoints.integration.test.ts

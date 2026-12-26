set -euo pipefail
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
export PGDATABASE
PGDATABASE="probe_$(openssl rand -hex 8)"
restore="restore_$(openssl rand -hex 8)"
createdb "$PGDATABASE"
createdb "$restore"
trap 'dropdb --if-exists "$restore"; dropdb --if-exists "$PGDATABASE"; rm -rf -- "$dir"' EXIT
psql -Xq -v ON_ERROR_STOP=1 -c "CREATE TABLE probe AS SELECT 'verified' AS marker"
age-keygen -o "$dir/key" 2>/dev/null
export BACKUP_RECIPIENT
BACKUP_RECIPIENT=$(age-keygen -y "$dir/key")
archive=$(bash scripts/security/backup.sh "$dir")
age-keygen -o "$dir/wrong" 2>/dev/null
if age -d -i "$dir/wrong" "$archive" >/dev/null 2>&1; then exit 1; fi
if head -c -1 "$archive" | age -d -i "$dir/key" >/dev/null 2>&1; then exit 1; fi
age -d -i "$dir/key" "$archive" | pg_restore --single-transaction --no-owner --no-privileges -d "$restore"
[[ $(psql -XAtq -d "$restore" -c "SELECT marker FROM probe") == verified ]]
echo "Encrypted PostgreSQL restore verified"

set -euo pipefail
umask 077
: "${PGDATABASE:?Set PGDATABASE and libpq connection variables}"
: "${BACKUP_RECIPIENT:?Set the public age recipient}"
[[ "$BACKUP_RECIPIENT" =~ ^age1[a-z0-9]+$ ]] || exit 2
destination=${1:?Provide an output directory or s3://bucket/prefix}
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
name="postgres-$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 8).dump.age"
pg_dump --no-password --format=custom --no-owner --no-privileges | age -r "$BACKUP_RECIPIENT" -o "$tmp/$name"
if [[ "$destination" == s3://* ]]; then
  aws s3 cp "$tmp/$name" "${destination%/}/$name" --only-show-errors
else
  mv "$tmp/$name" "${destination%/}/$name"
fi
printf '%s\n' "${destination%/}/$name"

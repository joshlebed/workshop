#!/usr/bin/env bash
# Back up the production database: dump it, prove the dump restores into a
# throwaway Postgres 17, then upload it to the private backups bucket.
# Run by .github/workflows/db-backup.yml. Needs Docker and AWS credentials.
#
#   scripts/db-backup.sh             dump, restore, check, upload
#   scripts/db-backup.sh --no-upload the same without the upload
#
# Actions logs are public. pg_dump and pg_restore errors can contain hosts or
# rows, so they are discarded and each step reports only which one failed.
set -euo pipefail
umask 077

IMAGE="postgres:17"
REGION="${AWS_REGION:-us-east-1}"
CHECK="db-backup-check-$$"
DIR="$(mktemp -d)"
cleanup() {
  docker rm -f "$CHECK" >/dev/null 2>&1 || true
  rm -rf -- "$DIR"
}
trap cleanup EXIT
fail() {
  echo "::error::database backup: $1"
  exit 1
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/db-url.sh
source "$here/db-url.sh"
DB_URL="$(workshop_db_url readonly)" || fail "could not read the database URL"
export DB_URL
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$DB_URL"; fi

dumped=""
for attempt in 1 2 3; do
  # shellcheck disable=SC2016 # expanded inside the container
  if docker run --rm --network=host -e DB_URL -v "$DIR:/out" "$IMAGE" sh -c \
    'pg_dump --no-owner --no-privileges --format=custom --exclude-table-data=rate_limits \
      --file=/out/db.dump "$DB_URL"' 2>/dev/null; then
    dumped=1
    break
  fi
  echo "dump attempt $attempt failed"
  sleep 5
done
[ -n "$dumped" ] || fail "pg_dump failed 3 times"

docker run -d --name "$CHECK" -e POSTGRES_HOST_AUTH_METHOD=trust "$IMAGE" >/dev/null
# The image restarts Postgres once while initialising; TCP answers only after that.
timeout 60 bash -c "until docker exec $CHECK pg_isready -q -h 127.0.0.1 -U postgres; do sleep 1; done" ||
  fail "the check database did not start"
docker exec "$CHECK" psql -q -U postgres -c \
  "create database restored template template0 locale_provider builtin builtin_locale 'C.UTF-8'" >/dev/null ||
  fail "could not create the check database"
docker exec -i "$CHECK" pg_restore -U postgres -d restored --no-owner --no-privileges --exit-on-error \
  <"$DIR/db.dump" >/dev/null 2>&1 || fail "the dump does not restore"

# The app's tables under their live name (a dump of a handed-over database has
# them under `public_moved`), real rows, and a complete migration journal.
journal="$(grep -c '"tag"' "$here/../apps/backend/drizzle/meta/_journal.json")"
state="$(docker exec "$CHECK" psql -U postgres -d restored -At -c "
  select (select count(*) > 0 from public.users) and (select count(*) > 0 from public.lists)
    and (select count(*) > 0 from public.game_scores) and (select count(*) > 0 from public.auth_sessions)
    and (select count(*) from drizzle.__drizzle_migrations) >= $journal - 1" 2>/dev/null)" || state=""
[ "$state" = "t" ] || fail "the restored copy is missing tables, rows or migrations"
echo "dump restores and has the app's data"

if [ "${1:-}" = "--no-upload" ]; then exit 0; fi
account="$(aws sts get-caller-identity --query Account --output text)" || fail "no AWS credentials"
key="dumps/$(date -u +%Y/%m/%d/%H%M%SZ).dump"
aws s3api put-object --region "$REGION" --bucket "workshop-prod-db-backups-$account" --key "$key" \
  --body "$DIR/db.dump" --output text >/dev/null 2>&1 || fail "upload failed"
echo "uploaded $key"

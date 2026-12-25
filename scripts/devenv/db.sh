#!/usr/bin/env bash
# Sourced by scripts/devenv/{setup,resume,snapshot-prod}.sh — shared by
# Niteshift sandboxes and Amp orbs.
#
# The sandbox always runs against the local `workshop-pg` container (docker,
# PG 17 to match prod, host networking; see postgres.sh). Any DATABASE_URL
# Niteshift injects is ignored on purpose: the local DB is seeded from prod's
# latest backup with synthetic push tokens (see workshop_snapshot_prod_into_local).
# Nothing here ever connects to the live database.
#
# The database name comes from the dev environment profile (profile.sh):
# `workshop` for the default snapshot profile, `workshop_synthetic` for the
# opt-in synthetic one. Both live in the same container; the synthetic profile
# never reads, restores over or scrubs the snapshot database.
#
# Exports DATABASE_URL (always a local URL).

WORKSHOP_DEVENV_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$WORKSHOP_DEVENV_DIR/profile.sh"
WORKSHOP_LOCAL_DB_SERVER_URL="postgres://postgres:postgres@localhost:5432"
# The snapshot database. Only the snapshot profile restores into it.
WORKSHOP_SNAPSHOT_DB_NAME="workshop"
WORKSHOP_LOCAL_DB_URL="$WORKSHOP_LOCAL_DB_SERVER_URL/$WORKSHOP_SNAPSHOT_DB_NAME"
WORKSHOP_PG_IMAGE="postgres:17"
# Buckets from infra/images.tf and infra/db_backups.tf, named `<prefix>-<purpose>-<account id>`.
WORKSHOP_BUCKET_PREFIX="workshop-prod"
# The legacy prod.dump can contain live push tokens. Never read or refresh it.
WORKSHOP_SNAPSHOT_KEY="prod-sanitized-v1.dump"
# Where the backend's local image driver reads and writes for the snapshot
# profile (IMAGE_STORAGE_DIR default). workshop_resolve_database_url points it
# at the active profile's directory.
WORKSHOP_LOCAL_IMAGE_DIR="apps/backend/.data/images"

# The snapshot paths below copy prod. The synthetic profile must never reach
# them, whatever the caller.
workshop_refuse_synthetic() {
  if workshop_profile_is_synthetic; then
    echo "the synthetic profile never copies prod ($1 refused); switch with scripts/devenv/use-profile.sh snapshot" >&2
    return 1
  fi
}

workshop_bucket() {
  local account
  account="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)" || return 1
  [ -n "$account" ] && [ "$account" != "None" ] || return 1
  printf '%s-%s-%s' "$WORKSHOP_BUCKET_PREFIX" "$1" "$account"
}

# Print the newest prod backup as `<key> <time>`. scripts/db-backup.sh names them
# by date, so the last key is the newest.
workshop_latest_backup() {
  local bucket latest
  bucket="$(workshop_bucket db-backups)" || return 1
  # shellcheck disable=SC2016 # the backticks are JMESPath
  latest="$(aws s3api list-objects-v2 --bucket "$bucket" --prefix dumps/ --output text \
    --query 'sort_by(Contents || `[]`, &Key)[-1].[Key, LastModified]' 2>/dev/null)" || return 1
  case "$latest" in
    dumps/*) printf '%s\n' "$latest" ;;
    *) return 1 ;;
  esac
}

# Download the shared sanitized dump into $1 when it was made from the newest
# backup, taken at $2. Returns 1 (and leaves no file) otherwise.
# SNAPSHOT_FRESH=1 skips it.
workshop_fetch_cached_dump() {
  local dump="$1" taken="$2" bucket modified
  [ "${SNAPSHOT_FRESH:-0}" = "1" ] && return 1
  bucket="$(workshop_bucket dev-snapshots)" || return 1
  modified="$(aws s3api head-object --bucket "$bucket" --key "$WORKSHOP_SNAPSHOT_KEY" \
    --query LastModified --output text 2>/dev/null)" || return 1
  [ "$(date -d "$modified" +%s)" -gt "$(date -d "$taken" +%s)" ] || return 1
  if aws s3 cp "s3://$bucket/$WORKSHOP_SNAPSHOT_KEY" "$dump" --only-show-errors &&
    docker run --rm -v "$(dirname "$dump"):/out" "$WORKSHOP_PG_IMAGE" \
      pg_restore --list "/out/$(basename "$dump")" >/dev/null; then
    echo "using the sanitized copy of prod's backup from $taken"
    return 0
  fi
  rm -f "$dump"
  return 1
}

# Copy prod's uploaded images (profile pictures, list covers) into the local
# image directory, so the prod copy's rows have their pictures. Best effort:
# without it those rows show initials, and local uploads still work.
workshop_sync_prod_images() {
  local bucket
  workshop_refuse_synthetic "image sync" || return 1
  bucket="$(workshop_bucket images)" || {
    echo "no AWS identity; skipping image sync" >&2
    return 0
  }
  mkdir -p "$WORKSHOP_LOCAL_IMAGE_DIR"
  if aws s3 sync "s3://$bucket" "$WORKSHOP_LOCAL_IMAGE_DIR" --exclude "state/*" \
    --only-show-errors 2>/dev/null; then
    echo "local image directory mirrors s3://$bucket"
  else
    echo "image sync from s3://$bucket failed; prod rows will show initials" >&2
  fi
}

workshop_resolve_database_url() {
  workshop_profile_resolve || return 1
  DATABASE_URL="$WORKSHOP_LOCAL_DB_SERVER_URL/$WORKSHOP_DB_NAME"
  WORKSHOP_LOCAL_IMAGE_DIR="apps/backend/$WORKSHOP_IMAGE_DIR"
  export DATABASE_URL
}

# Create the active profile's database when it doesn't exist yet. Never drops
# or restores anything, so an existing database is always kept as it is.
workshop_ensure_profile_database() {
  local exists
  exists="$(docker exec workshop-pg psql -X -U postgres -d postgres -Atq \
    -c "SELECT 1 FROM pg_database WHERE datname = '$WORKSHOP_DB_NAME'")" || return 1
  if [ "$exists" != "1" ]; then
    echo "creating local database $WORKSHOP_DB_NAME"
    docker exec workshop-pg createdb -U postgres "$WORKSHOP_DB_NAME" || return 1
  fi
}

# True when the active profile's database already has the app schema (a prior
# snapshot or seed). Used to switch back to a profile without replacing it.
workshop_profile_database_populated() {
  local has
  has="$(docker exec workshop-pg psql -X -U postgres -d "$WORKSHOP_DB_NAME" -Atq \
    -c "SELECT to_regclass('public.users') IS NOT NULL" 2>/dev/null)" || return 1
  [ "$has" = "t" ]
}

# Start the `workshop-pg` container (idempotent, see postgres.sh) and block
# until it accepts connections (bounded, ~60s).
workshop_ensure_local_postgres() {
  "$WORKSHOP_DEVENV_DIR/postgres.sh"
  local i
  for i in $(seq 1 120); do
    if docker exec workshop-pg pg_isready -U postgres -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  echo "postgres did not become ready in 60s" >&2
  docker logs --tail 50 workshop-pg >&2 || true
  return 1
}

# Replace the local `workshop` database with prod's latest backup.
#
# .github/workflows/db-backup.yml dumps prod about once a day, so the copy is up
# to about a day old. The first sandbox after each backup replaces its push tokens
# and shares the result; the rest download that. SNAPSHOT_FRESH=1 sanitizes the
# backup again. For newer data, run that workflow first.
#
# Dumps are custom-format, data + schema, no owners/privileges (prod's roles
# don't exist locally), without `rate_limits` rows. Returns 1 (without touching
# the local DB) when there is no backup to be had; it never falls back to the
# live database.
workshop_snapshot_prod_into_local() (
  local dir dump latest key taken
  workshop_refuse_synthetic "prod snapshot" || return 1
  if ! latest="$(workshop_latest_backup)"; then
    echo "no prod backup readable in S3" >&2
    return 1
  fi
  read -r key taken <<<"$latest"
  umask 077
  dir="$(mktemp -d)" || return 1
  trap 'rm -rf -- "$dir"' EXIT
  dump="$dir/prod.dump"
  if ! workshop_fetch_cached_dump "$dump" "$taken" && ! workshop_fetch_backup "$dir" "$key"; then
    return 1
  fi
  workshop_restore_dump "$dir"
)

# Only update the local cluster, and by default only the active profile's
# database. Existing sandboxes may predate push_tokens (or be empty before
# setup runs migrations), so only that path allows absence.
workshop_scrub_push_tokens() {
  local database="${1:-${WORKSHOP_DB_NAME:-workshop}}" allow_missing="${2:-true}"
  docker exec -i workshop-pg psql -X -U postgres -d "$database" -q \
    -v ON_ERROR_STOP=1 -v allow_missing="$allow_missing" <<'SQL'
\if :allow_missing
SELECT to_regclass('public.push_tokens') IS NOT NULL AS has_push_tokens \gset
\if :has_push_tokens
\else
\quit
\endif
\endif
UPDATE public.push_tokens
SET expo_push_token = 'sandbox:' || encode(sha256(convert_to(expo_push_token, 'UTF8')), 'hex')
WHERE expo_push_token !~ '^sandbox:[0-9a-f]{64}$';
SQL
}

# Restore the raw dump into a scratch database, scrub it, then export the
# sanitized archive. The scratch database is never used by the backend.
workshop_sanitize_dump() (
  local dir="$1" scratch_db="workshop_snapshot_${BASHPID}_${RANDOM}"
  docker exec workshop-pg createdb -U postgres "$scratch_db" || return 1
  trap 'docker exec workshop-pg dropdb -U postgres "$scratch_db"' EXIT

  # pg_restore errors can contain COPY data. Keep them out of setup logs.
  if ! docker exec -i workshop-pg pg_restore -U postgres -d "$scratch_db" \
    --no-owner --no-privileges --exit-on-error < "$dir/raw.dump" 2>/dev/null; then
    echo "could not restore raw dump into scratch database" >&2
    return 1
  fi
  rm -f -- "$dir/raw.dump" || return 1
  workshop_scrub_push_tokens "$scratch_db" false || return 1
  docker exec workshop-pg pg_dump -U postgres -d "$scratch_db" \
    --no-owner --no-privileges --format=custom > "$dir/prod.dump" || return 1

  docker exec workshop-pg dropdb -U postgres "$scratch_db" || return 1
  trap - EXIT
)

# Download backup $2, sanitize it into $1/prod.dump, and share the result.
workshop_fetch_backup() {
  local dir="$1" key="$2" dump="$1/prod.dump" bucket
  workshop_refuse_synthetic "prod backup" || return 1
  # Every step checks its own status: callers run this as `if fn; then`, which
  # disables `set -e` inside the function, so a failure used to fall through,
  # drop the local DB, and still report success (empty sandbox DB).
  bucket="$(workshop_bucket db-backups)" || return 1
  echo "downloading prod backup $key"
  if ! aws s3 cp "s3://$bucket/$key" "$dir/raw.dump" --only-show-errors; then
    echo "backup download failed; local DB left untouched" >&2
    return 1
  fi
  if ! workshop_sanitize_dump "$dir"; then
    echo "snapshot sanitization failed; local workshop DB and cache left untouched" >&2
    return 1
  fi
  # Share it. Best effort: the bucket may not exist yet, and a sandbox that
  # cannot upload still has its own dump.
  if bucket="$(workshop_bucket dev-snapshots)" &&
    aws s3 cp "$dump" "s3://$bucket/$WORKSHOP_SNAPSHOT_KEY" --only-show-errors 2>/dev/null; then
    echo "cached the dump for other sandboxes"
  fi
}

# Restore the sanitized $1/prod.dump over the local `workshop` database.
workshop_restore_dump() {
  local dir="$1"
  workshop_refuse_synthetic "snapshot restore" || return 1
  echo "restoring into local workshop db"
  docker exec workshop-pg psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
    -c "DROP DATABASE IF EXISTS $WORKSHOP_SNAPSHOT_DB_NAME WITH (FORCE);" \
    -c "CREATE DATABASE $WORKSHOP_SNAPSHOT_DB_NAME;" || return 1
  if ! docker run --rm --network=host -v "$dir:/out" "$WORKSHOP_PG_IMAGE" \
    pg_restore --no-owner --no-privileges --exit-on-error \
    --dbname="$WORKSHOP_LOCAL_DB_URL" /out/prod.dump; then
    echo "pg_restore failed; local DB is partial — re-run scripts/devenv/snapshot-prod.sh" >&2
    return 1
  fi
  echo "local workshop db now has a sanitized prod snapshot"
}

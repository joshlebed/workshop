#!/usr/bin/env bash
# Open a psql shell against the production Postgres, pulling the connection
# string from SSM. Read-only once a read-only connection is set (scripts/db-url.sh);
# pass --write to change rows.
# Requires: aws CLI configured, psql installed.
set -euo pipefail

if ! command -v psql >/dev/null 2>&1; then
  echo "psql not found. Install postgresql client: brew install libpq && brew link --force libpq" >&2
  exit 1
fi

# shellcheck source=scripts/db-url.sh
source "$(dirname "${BASH_SOURCE[0]}")/db-url.sh"
kind="readonly"
if [ "${1:-}" = "--write" ]; then kind="app"; fi
DB_URL="$(workshop_db_url "$kind")" || {
  echo "Could not read the database URL from SSM. Are you signed in to AWS?" >&2
  exit 1
}

echo "Connecting to production Postgres ($kind). Be careful."
exec psql "$DB_URL"

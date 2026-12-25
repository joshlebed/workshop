#!/usr/bin/env bash
# Re-copy prod's latest backup into the local postgres (drops local data), then
# apply any migrations on this branch and re-sync prod's uploaded images.
# Run from an agent shell:
#   scripts/devenv/snapshot-prod.sh                  # the latest backup
#   SNAPSHOT_FRESH=1 scripts/devenv/snapshot-prod.sh # sanitize it again
# Refused in the synthetic profile (scripts/devenv/profile.sh): switch with
# scripts/devenv/use-profile.sh snapshot first.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/db.sh"
# Migrations read config from apps/backend/.env (written by setup).
set -a
# shellcheck disable=SC1091
source apps/backend/.env
set +a
workshop_resolve_database_url
if workshop_profile_is_synthetic; then
  echo "snapshot-prod.sh: the synthetic profile never copies prod." >&2
  echo "Switch first: scripts/devenv/use-profile.sh snapshot" >&2
  exit 1
fi
workshop_ensure_local_postgres
workshop_snapshot_prod_into_local
pnpm --filter @workshop/backend run db:migrate
workshop_sync_prod_images

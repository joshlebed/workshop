#!/usr/bin/env bash
# Shared resume for Niteshift (.niteshift/resume) and Amp (.agents/resume).
# Brings the `workshop-pg` container back if a suspend stopped it. Data lives
# in the workshop-pg17-data volume and survives; the prod copy is NOT re-taken
# here (use scripts/devenv/snapshot-prod.sh). Keeps the persisted profile
# (scripts/devenv/profile.sh) and only touches that profile's database.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
log() { printf '[devenv-resume] %s\n' "$*"; }

# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/db.sh"

workshop_resolve_database_url
log "profile: $WORKSHOP_DEVENV_PROFILE (database $WORKSHOP_DB_NAME)"
log "ensuring local postgres"
workshop_ensure_local_postgres
workshop_ensure_profile_database
log "scrubbing push tokens in $WORKSHOP_DB_NAME"
workshop_scrub_push_tokens

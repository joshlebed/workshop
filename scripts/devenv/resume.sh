#!/usr/bin/env bash
# Shared resume for Niteshift (.niteshift/resume) and Amp (.agents/resume).
# Brings the `workshop-pg` container back if a suspend stopped it. Data lives
# in the workshop-pg17-data volume and survives; the prod copy is NOT re-taken
# here (use scripts/devenv/snapshot-prod.sh).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
log() { printf '[devenv-resume] %s\n' "$*"; }

# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/db.sh"

workshop_resolve_database_url
log "ensuring local postgres"
workshop_ensure_local_postgres
log "scrubbing push tokens in the existing local database"
workshop_scrub_push_tokens

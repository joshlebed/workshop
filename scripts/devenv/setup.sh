#!/usr/bin/env bash
# Shared, idempotent setup for every cloud dev environment: Niteshift
# (.niteshift/setup) and Amp (.agents/setup) both exec this, so the two can't
# drift. Platform-only work (e.g. Amp's PATH and AWS wiring) stays in those
# thin entry points; everything a sandbox needs to *run* the apps lives here.
# Long-running processes are declared in .niteshift/services.yaml and
# .amp/services.yaml, which call the same wrappers in this directory
# (scripts/check-devenv-parity.mjs keeps them in step).
#
# Safe to re-run by hand from an agent shell.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
log() { printf '[devenv-setup %s] %s\n' "$(date +%H:%M:%S)" "$*"; }
SECONDS=0

# 1) Pinned toolchain (.mise.toml: node 24, pnpm, terraform, actionlint, gitleaks).
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
log "installing pinned toolchain via mise"
workshop_ensure_toolchain "$REPO_DIR"

# 2) Keep the working tree clean — exclude files this lifecycle generates.
EXCLUDE_FILE=".git/info/exclude"
for entry in "apps/backend/.env" ".claude/"; do
  if ! grep -qxF "$entry" "$EXCLUDE_FILE" 2>/dev/null; then
    printf '%s\n' "$entry" >>"$EXCLUDE_FILE"
  fi
done

# 3) Database: always the local `workshop-pg` container (any injected Neon
#    DATABASE_URL is ignored — see db.sh).
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/db.sh"
workshop_resolve_database_url
log "starting local postgres"
workshop_ensure_local_postgres
log "scrubbing push tokens in the existing local database"
workshop_scrub_push_tokens

# 4) Dependencies.
log "pnpm install"
pnpm install --frozen-lockfile --prefer-offline
# Playwright browser for `pnpm e2e`, pinned by the lockfile's @playwright/test.
log "playwright install chromium"
pnpm exec playwright install chromium

# 5) apps/backend/.env — read by the backend wrapper and by drizzle-kit / seed
#    tooling. Holds no third-party keys (backend.sh resolves those at start),
#    because on Amp this file lands in a shared snapshot. SESSION_SECRET only
#    signs local tokens: an injected value wins (Niteshift's repository
#    variable), then the existing file's, then a fresh random one.
#    STAGE is pinned to local: the DB is a prod copy, and a local stage sends
#    pushes to the push-recorder instead of Expo.
#    Dev auth is on: the web bundle auto-signs-in as joshlebed@gmail.com.
existing_secret="$(sed -n 's/^SESSION_SECRET=//p' apps/backend/.env 2>/dev/null || true)"
session_secret="${SESSION_SECRET:-${existing_secret:-$(openssl rand -hex 32)}}"
log "writing apps/backend/.env"
umask 077
cat >apps/backend/.env <<ENV
STAGE=local
DATABASE_URL=${DATABASE_URL}
SESSION_SECRET=${session_secret}
SES_FROM_ADDRESS=noreply@example.com
AWS_REGION=us-east-1
LOG_LEVEL=debug
PORT=8787
DEV_AUTH_ENABLED=1
ENV
umask 022
# Migrations and the seed read config from the process env, not the file.
set -a
# shellcheck disable=SC1091
source apps/backend/.env
set +a

# 6) Seed the local DB with the sanitized prod copy (realistic repro). Needs
#    the sandbox's AWS role. PROD_SNAPSHOT=0 skips it; without AWS it falls
#    back to the synthetic dev seed. Re-copy later with snapshot-prod.sh.
SNAPSHOTTED=0
if [ "${PROD_SNAPSHOT:-1}" = "1" ]; then
  log "copying prod database into local postgres"
  if workshop_snapshot_prod_into_local; then
    SNAPSHOTTED=1
    # The prod rows point at pictures in the image bucket; bring those too.
    workshop_sync_prod_images
  else
    log "prod snapshot unavailable — falling back to synthetic seed"
  fi
fi

# 7) Drizzle migrations — on top of the prod copy, so a branch's new
#    migrations get exercised against real data.
log "running db migrations"
pnpm --filter @workshop/backend run db:migrate

# 8) Synthetic dev seed, only when there's no prod copy (idempotent;
#    SEED_DEV_DATA=0 skips it, SEED_DEV_DATA=1 forces it).
SEED_DEFAULT=$((1 - SNAPSHOTTED))
if [ "${SEED_DEV_DATA:-$SEED_DEFAULT}" = "1" ]; then
  log "seeding dev data"
  pnpm --filter @workshop/backend run db:seed
else
  log "skipping synthetic dev seed (prod copy present or SEED_DEV_DATA=0)"
fi

log "setup complete in ${SECONDS}s"

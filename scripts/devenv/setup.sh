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
#
# Profiles (scripts/devenv/profile.sh): the default `snapshot` profile is the
# behavior described below. WORKSHOP_DEVENV_PROFILE=synthetic (or
# scripts/devenv/use-profile.sh synthetic) uses its own database, image
# directory and session secret, seeds synthetic data only, and makes no cloud
# calls: no prod snapshot, image sync, SSM, model keys or webhooks.
# WORKSHOP_PRESERVE_DB=1 keeps an existing profile database as it is (no
# snapshot, no seed) — use-profile.sh sets it when switching back.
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
#    DATABASE_URL is ignored — see db.sh), in the active profile's database.
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/db.sh"
workshop_resolve_database_url
workshop_profile_persist
log "profile: $WORKSHOP_DEVENV_PROFILE (database $WORKSHOP_DB_NAME)"
log "starting local postgres"
workshop_ensure_local_postgres
workshop_ensure_profile_database
PRESERVED=0
if [ "${WORKSHOP_PRESERVE_DB:-0}" = "1" ] && workshop_profile_database_populated; then
  PRESERVED=1
  log "keeping the existing $WORKSHOP_DB_NAME database (WORKSHOP_PRESERVE_DB=1)"
fi
log "scrubbing push tokens in $WORKSHOP_DB_NAME"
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
#    Dev auth is on: both apps auto-sign-in (and their dev buttons sign in)
#    as the backend's configured identity, which the seed populates:
#    joshlebed@gmail.com by default, a synthetic non-admin user in the
#    synthetic profile. That profile also pins the push recorder and blanks
#    every webhook, so nothing reaches a phone or a channel even if injected.
session_secret="$(workshop_profile_session_secret)"
log "writing apps/backend/.env"
umask 077
cat >apps/backend/.env.tmp <<ENV
WORKSHOP_DEVENV_PROFILE=${WORKSHOP_DEVENV_PROFILE}
STAGE=local
DATABASE_URL=${DATABASE_URL}
SESSION_SECRET=${session_secret}
SES_FROM_ADDRESS=noreply@example.com
AWS_REGION=us-east-1
LOG_LEVEL=debug
PORT=8787
DEV_AUTH_ENABLED=1
IMAGE_STORAGE_DIR=${WORKSHOP_IMAGE_DIR}
ENV
if workshop_profile_is_synthetic; then
  cat >>apps/backend/.env.tmp <<'ENV'
DEV_AUTH_EMAIL=preview@workshop.local
DEV_AUTH_DISPLAY_NAME=Jordan
EXPO_PUSH_URL=http://127.0.0.1:9911/push
OPENAI_API_KEY=
TYPESAFE_API_KEY=
DISCORD_NOTIFY_WEBHOOK_URL=
DISCORD_HIGHSCORE_ALERTS_WEBHOOK_URL=
DISCORD_HIGHSCORE_USAGE_WEBHOOK_URL=
ENV
fi
mv apps/backend/.env.tmp apps/backend/.env
umask 022
mkdir -p "apps/backend/$WORKSHOP_IMAGE_DIR"
# Migrations and the seed read config from the process env, not the file.
set -a
# shellcheck disable=SC1091
source apps/backend/.env
set +a

# 6) Seed the local DB with the sanitized prod copy (realistic repro). Needs
#    the sandbox's AWS role. PROD_SNAPSHOT=0 skips it; without AWS it falls
#    back to the synthetic dev seed. Re-copy later with snapshot-prod.sh.
SNAPSHOTTED=0
if workshop_profile_is_synthetic; then
  log "synthetic profile: no prod snapshot or image sync"
elif [ "$PRESERVED" = "1" ]; then
  SNAPSHOTTED=1
elif [ "${PROD_SNAPSHOT:-1}" = "1" ]; then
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
#    SEED_DEV_DATA=0 skips it, SEED_DEV_DATA=1 forces it). The synthetic
#    profile always seeds its own database; the seed resumes whatever an
#    interrupted run left.
SEED_DEFAULT=$((1 - SNAPSHOTTED))
if workshop_profile_is_synthetic; then
  log "seeding synthetic data"
  pnpm --filter @workshop/backend run db:seed
elif [ "$PRESERVED" = "1" ]; then
  log "skipping dev seed (kept existing database)"
elif [ "${SEED_DEV_DATA:-$SEED_DEFAULT}" = "1" ]; then
  log "seeding dev data"
  pnpm --filter @workshop/backend run db:seed
else
  log "skipping synthetic dev seed (prod copy present or SEED_DEV_DATA=0)"
fi

log "setup complete in ${SECONDS}s (profile $WORKSHOP_DEVENV_PROFILE)"

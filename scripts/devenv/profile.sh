#!/usr/bin/env bash
# Sourced by scripts/devenv/{setup,resume,backend,snapshot-prod,use-profile}.sh.
#
# A dev environment profile decides which local database, image directory and
# session secret the sandbox uses, and whether anything may touch the cloud:
#
#   snapshot   (default) the `workshop` database, a sanitized prod copy when
#              the sandbox's AWS role can fetch one, model keys from SSM.
#   synthetic  (opt-in) the `workshop_synthetic` database, seeded with
#              synthetic data only. No prod snapshot, image sync, SSM, model
#              keys, webhooks or AWS credentials. Snapshot refresh is blocked.
#
# Selection: $WORKSHOP_DEVENV_PROFILE, else the persisted selector
# ($REPO_DIR/.data/devenv/profile, git-ignored), else `snapshot`. Switch with
# scripts/devenv/use-profile.sh <profile>, which persists the choice. Each
# profile keeps its own session secret under .data/devenv/, so switching never
# invalidates the other profile's sessions or reuses its credentials.
#
# Exports WORKSHOP_DEVENV_PROFILE, WORKSHOP_DB_NAME, WORKSHOP_IMAGE_DIR
# (relative to apps/backend, as IMAGE_STORAGE_DIR expects).

WORKSHOP_DEVENV_PROFILES="snapshot synthetic"
WORKSHOP_DEVENV_STATE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/.data/devenv"
WORKSHOP_DEVENV_SELECTOR="$WORKSHOP_DEVENV_STATE_DIR/profile"

workshop_profile_valid() {
  case " $WORKSHOP_DEVENV_PROFILES " in
    *" $1 "*) return 0 ;;
  esac
  return 1
}

# Resolve the active profile and its resources. Fails on an unknown name.
workshop_profile_resolve() {
  local profile="${WORKSHOP_DEVENV_PROFILE:-}"
  if [ -z "$profile" ] && [ -f "$WORKSHOP_DEVENV_SELECTOR" ]; then
    profile="$(tr -d '[:space:]' <"$WORKSHOP_DEVENV_SELECTOR")"
  fi
  profile="${profile:-snapshot}"
  if ! workshop_profile_valid "$profile"; then
    echo "unknown dev environment profile '$profile' (expected one of: $WORKSHOP_DEVENV_PROFILES)" >&2
    return 1
  fi
  WORKSHOP_DEVENV_PROFILE="$profile"
  case "$profile" in
    snapshot)
      WORKSHOP_DB_NAME="workshop"
      WORKSHOP_IMAGE_DIR=".data/images"
      ;;
    synthetic)
      WORKSHOP_DB_NAME="workshop_synthetic"
      WORKSHOP_IMAGE_DIR=".data/profiles/synthetic/images"
      ;;
  esac
  export WORKSHOP_DEVENV_PROFILE WORKSHOP_DB_NAME WORKSHOP_IMAGE_DIR
}

# Persist the resolved profile so resume and later setups keep it.
workshop_profile_persist() {
  mkdir -p "$WORKSHOP_DEVENV_STATE_DIR"
  printf '%s\n' "$WORKSHOP_DEVENV_PROFILE" >"$WORKSHOP_DEVENV_SELECTOR.tmp"
  mv "$WORKSHOP_DEVENV_SELECTOR.tmp" "$WORKSHOP_DEVENV_SELECTOR"
}

workshop_profile_is_synthetic() {
  [ "${WORKSHOP_DEVENV_PROFILE:-}" = "synthetic" ]
}

# Before setup rewrites apps/backend/.env, keep the secret it holds under the
# profile that wrote it (unmarked files predate profiles: snapshot), so
# switching away and back keeps that profile's sessions valid.
workshop_profile_stash_env_secret() {
  local owner secret file
  [ -f apps/backend/.env ] || return 0
  owner="$(sed -n 's/^WORKSHOP_DEVENV_PROFILE=//p' apps/backend/.env)"
  owner="${owner:-snapshot}"
  workshop_profile_valid "$owner" || return 0
  file="$WORKSHOP_DEVENV_STATE_DIR/$owner.session_secret"
  [ -s "$file" ] && return 0
  secret="$(sed -n 's/^SESSION_SECRET=//p' apps/backend/.env)"
  [ -n "$secret" ] || return 0
  (
    umask 077
    mkdir -p "$WORKSHOP_DEVENV_STATE_DIR"
    printf '%s\n' "$secret" >"$file"
  )
}

# Print this profile's session secret, creating it on first use.
#
# snapshot keeps today's precedence: an injected SESSION_SECRET (Niteshift's
# repository variable), then the secret an earlier snapshot setup wrote (kept
# by workshop_profile_stash_env_secret), then a fresh one. synthetic never
# takes the injected one: it always uses its own random secret, so its tokens
# are useless against any other database and vice versa.
workshop_profile_session_secret() {
  local file="$WORKSHOP_DEVENV_STATE_DIR/$WORKSHOP_DEVENV_PROFILE.session_secret" secret=""
  workshop_profile_stash_env_secret
  workshop_profile_is_synthetic || secret="${SESSION_SECRET:-}"
  [ -z "$secret" ] && [ -s "$file" ] && secret="$(cat "$file")"
  [ -n "$secret" ] || secret="$(openssl rand -hex 32)"
  (
    umask 077
    mkdir -p "$WORKSHOP_DEVENV_STATE_DIR"
    printf '%s\n' "$secret" >"$file"
  )
  printf '%s' "$secret"
}

#!/usr/bin/env bash
# Switch this sandbox's dev environment profile (see profile.sh):
#
#   scripts/devenv/use-profile.sh synthetic   # isolated synthetic database
#   scripts/devenv/use-profile.sh snapshot    # back to the default profile
#   scripts/devenv/use-profile.sh             # print the active profile
#
# Persists the selector, then re-runs setup with WORKSHOP_PRESERVE_DB=1, so a
# profile database that already exists is kept exactly as it is: switching
# back to snapshot never restores a prod copy over the existing database (run
# snapshot-prod.sh for that). A profile database that doesn't exist yet is
# set up as a normal setup would. Restart the backend afterwards so it picks
# up the new apps/backend/.env (`ns services restart backend` on Niteshift).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/profile.sh"

if [ $# -eq 0 ]; then
  WORKSHOP_DEVENV_PROFILE="" workshop_profile_resolve
  echo "$WORKSHOP_DEVENV_PROFILE"
  exit 0
fi
if [ $# -ne 1 ] || ! workshop_profile_valid "$1"; then
  echo "usage: scripts/devenv/use-profile.sh [$(echo "$WORKSHOP_DEVENV_PROFILES" | tr ' ' '|')]" >&2
  exit 2
fi

WORKSHOP_DEVENV_PROFILE="$1" WORKSHOP_PRESERVE_DB=1 "$REPO_DIR/scripts/devenv/setup.sh"
echo "[use-profile] active profile: $1. Restart the backend to use it (ns services restart backend)."

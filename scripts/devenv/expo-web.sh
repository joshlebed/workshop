#!/usr/bin/env bash
# Service wrapper for an Expo web dev server: `expo-web.sh <pnpm-filter>`.
# Used by the `highscore` (highscore-app, :8082) and `workshop` (workshop-app,
# :8083) services on both Niteshift and Amp.
#
# Expo CLI's CorsMiddleware only whitelists `localhost` plus
# `expo.extra.router.origin`; the Niteshift preview proxy keeps the iframe
# `Origin: https://ns-<port>-<id>.preview.niteshift.dev`, so without the
# whitelist every POST from the preview bounces with a 401 HTML page before
# our /api dev proxy sees it. Each app's app.config.ts reads
# EXPO_DEV_SERVER_ALLOWED_ORIGIN; derive it for *this* service's port from
# NITESHIFT_PORT_<port>_URL (present on tasks started after the manifest was
# committed) or the preview URL template, or on Amp from the portal's
# PUBLIC_URL (same reason: `*.onamp.dev` origins). Clear the legacy named-port variable
# so one app doesn't inherit the other's preview origin.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"

filter="${1:?usage: expo-web.sh <pnpm-filter>}"
port="${PORT:?PORT is exported by the supervisor}"

unset NITESHIFT_WEB_APP_EXPO_REACT_NATIVE_WEB_URL
port_var="NITESHIFT_PORT_${port}_URL"
origin="${!port_var:-}"
if [ -z "$origin" ] && [ -n "${NITESHIFT_PREVIEW_URL_TEMPLATE:-}" ]; then
  origin="${NITESHIFT_PREVIEW_URL_TEMPLATE//\{port\}/$port}"
fi
if [ -z "$origin" ] && [ -n "${PUBLIC_URL:-}" ]; then
  origin="$(printf '%s' "$PUBLIC_URL" | grep -oE '^https?://[^/]+')"
fi
if [ -n "$origin" ]; then
  export EXPO_DEV_SERVER_ALLOWED_ORIGIN="$origin"
  echo "[expo-web] allowed preview origin: $origin"
fi

# Port from the manifest, not the app's `web` script: HighScore's still says
# :8081 and Workshop's :8082, and those scripts are part of each app's iOS
# fingerprint (editing one forces a native version bump).
exec pnpm --filter "$filter" exec expo start --web --port "$port"

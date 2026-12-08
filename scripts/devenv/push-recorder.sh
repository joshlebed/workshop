#!/usr/bin/env bash
# Service wrapper: loopback-only sink for pushes (127.0.0.1:9911). The backend
# runs at STAGE=local, so every push lands here and nothing reaches a phone.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
exec pnpm --filter @workshop/backend exec tsx scripts/local-push-recorder.ts

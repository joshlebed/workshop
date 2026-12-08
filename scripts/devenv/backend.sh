#!/usr/bin/env bash
# Service wrapper for the Hono backend (:8787). Sources apps/backend/.env
# (written by scripts/devenv/setup.sh). The OpenAI and TypeSafe keys are not
# in that file, because on Amp it lands in a shared snapshot: they come from
# the service environment when set, otherwise from SSM via the sandbox's AWS
# role, and stay in this process's environment only. Missing keys are fine:
# those features fall back.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
set -a
# shellcheck disable=SC1091
source apps/backend/.env
set +a

ssm_value() {
  timeout 15 aws ssm get-parameter --name "$1" --with-decryption \
    --query Parameter.Value --output text 2>/dev/null || true
}
[ -n "${OPENAI_API_KEY:-}" ] || OPENAI_API_KEY="$(ssm_value /workshop-prod/openai_api_key)"
[ -n "${TYPESAFE_API_KEY:-}" ] || TYPESAFE_API_KEY="$(ssm_value /workshop-prod/typesafe_api_key)"
export OPENAI_API_KEY TYPESAFE_API_KEY

exec pnpm --filter @workshop/backend run dev

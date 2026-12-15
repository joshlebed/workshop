#!/usr/bin/env bash
# Service wrapper for the Hono backend (:8787). Sources apps/backend/.env
# (written by scripts/devenv/setup.sh). The OpenAI and TypeSafe keys are not
# in that file, because on Amp it lands in a shared snapshot: they come from
# the service environment when set, otherwise from SSM via the sandbox's AWS
# role, and stay in this process's environment only. Missing keys are fine:
# those features fall back.
#
# The synthetic profile (scripts/devenv/profile.sh) reads no SSM and gets no
# AWS credentials at all: model keys and webhooks stay blank (setup wrote them
# blank into .env), and the AWS SDK has no config, credentials or instance
# metadata to fall back on, so the backend cannot reach any cloud account.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"
# shellcheck disable=SC1091
source "$REPO_DIR/scripts/devenv/toolchain.sh"
set -a
# shellcheck disable=SC1091
source apps/backend/.env
set +a

if [ "${WORKSHOP_DEVENV_PROFILE:-}" = "synthetic" ]; then
  unset AWS_PROFILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN \
    AWS_ROLE_ARN AWS_WEB_IDENTITY_TOKEN_FILE AWS_CONTAINER_CREDENTIALS_FULL_URI \
    AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_CONTAINER_AUTHORIZATION_TOKEN
  export AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null
  export AWS_EC2_METADATA_DISABLED=true
  export OPENAI_API_KEY="" TYPESAFE_API_KEY=""
  echo "[backend] synthetic profile: no SSM, model keys or AWS credentials"
  exec pnpm --filter @workshop/backend run dev
fi

ssm_value() {
  timeout 15 aws ssm get-parameter --name "$1" --with-decryption \
    --query Parameter.Value --output text 2>/dev/null || true
}
[ -n "${OPENAI_API_KEY:-}" ] || OPENAI_API_KEY="$(ssm_value /workshop-prod/openai_api_key)"
[ -n "${TYPESAFE_API_KEY:-}" ] || TYPESAFE_API_KEY="$(ssm_value /workshop-prod/typesafe_api_key)"
export OPENAI_API_KEY TYPESAFE_API_KEY

exec pnpm --filter @workshop/backend run dev

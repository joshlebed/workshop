#!/usr/bin/env bash
# AWS credential_process for Amp orbs (wired into ~/.aws/config by .agents/setup).
# Mints a project-scoped Amp OIDC token and trades it for the workshop-prod-amp
# role (infra/amp.tf) with sts:AssumeRoleWithWebIdentity, then prints the
# Version-1 JSON the AWS SDKs and CLI read. The token stays in memory only.
set -euo pipefail

: "${WORKSHOP_AWS_ROLE_ARN:?WORKSHOP_AWS_ROLE_ARN must be set (Amp project environment variable)}"

amp_bin="$(command -v amp || echo "${AMP_BIN_DIR:-$HOME/.amp/bin}/amp")"
token="$("$amp_bin" orb id-token --audience workshop-prod-aws --subject-scope project --ttl-seconds 3600)"

# An empty config keeps this aws call from invoking this script again; the
# assume call itself is unsigned, so it needs no credentials.
unset AWS_PROFILE AWS_DEFAULT_PROFILE
AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null \
  aws sts assume-role-with-web-identity \
  --region us-east-1 \
  --role-arn "$WORKSHOP_AWS_ROLE_ARN" \
  --role-session-name "amp-${AMP_THREAD_ID:-setup}" \
  --web-identity-token "$token" \
  --duration-seconds 3600 \
  --query '{Version: `1`, AccessKeyId: Credentials.AccessKeyId, SecretAccessKey: Credentials.SecretAccessKey, SessionToken: Credentials.SessionToken, Expiration: Credentials.Expiration}' \
  --output json

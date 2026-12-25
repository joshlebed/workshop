#!/usr/bin/env bash
# The production connection string for one kind of work, from SSM. Prints a
# secret: only ever use it inside a command substitution.
#
#   DATABASE_URL="$(scripts/db-url.sh)"      the API's own connection (reads and writes)
#   scripts/db-url.sh readonly | migrate     dumps and lookups | schema changes
#
# Or source it and call `workshop_db_url`. See docs/database-runbook.md.
workshop_db_url() {
  local name url
  case "${1:-app}" in
    app) name=url ;;
    readonly | migrate) name="$1_url" ;;
    *) return 2 ;;
  esac
  url="$(aws ssm get-parameter --name "/workshop-prod/db/$name" --with-decryption \
    --region "${AWS_REGION:-us-east-1}" --query Parameter.Value --output text 2>/dev/null)" || return 1
  case "$url" in
    postgres://* | postgresql://*) printf '%s\n' "$url" ;;
    *) return 1 ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then workshop_db_url "${1:-app}"; fi

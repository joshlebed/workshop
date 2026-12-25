#!/usr/bin/env bash
# The production connection string for one kind of work, from SSM. Prints a
# secret: only ever use it inside a command substitution.
#
#   DATABASE_URL="$(scripts/db-url.sh)"      the API's own connection (reads and writes)
#   scripts/db-url.sh readonly | migrate     dumps and lookups | schema changes
#
# Or source it and call `workshop_db_url`. Supabase needs a separate connection
# for each; until those are set ("unset"), `db/url` serves everything (infra/ssm.tf).
workshop_db_url() {
  local name url names=(db/url)
  case "${1:-app}" in
    app) ;;
    readonly | migrate) names=("db/$1_url" db/url) ;;
    *) return 2 ;;
  esac
  for name in "${names[@]}"; do
    url="$(aws ssm get-parameter --name "/workshop-prod/$name" --with-decryption \
      --region "${AWS_REGION:-us-east-1}" --query Parameter.Value --output text 2>/dev/null)" || url=""
    case "$url" in
      postgres://* | postgresql://*)
        printf '%s\n' "$url"
        return 0
        ;;
    esac
  done
  return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then workshop_db_url "${1:-app}"; fi

#!/usr/bin/env bash
# Start the local Postgres 17 container `workshop-pg` if it isn't already
# running. Idempotent; used by setup, resume and snapshot-prod.sh on both
# Niteshift and Amp, so the database runs the same way in every sandbox.
#
# Detached with `--restart unless-stopped`, so dockerd brings it back after a
# suspend/wake; resume calls this again in case it didn't. Host networking:
# Niteshift DinD bridge networking is broken. PG 17 matches prod's major so
# pg_dump/pg_restore from the same image work. Data lives in the
# workshop-pg17-data volume. Logs: `docker logs workshop-pg`.
set -euo pipefail

NAME=workshop-pg

# Amp orbs ship Docker Engine with the daemon stopped.
if ! docker info >/dev/null 2>&1; then
  if [ "${AMP_ORB:-0}" = 1 ]; then
    sudo systemctl enable --now docker >/dev/null 2>&1
  fi
  for _ in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
fi

state="$(docker inspect -f '{{.State.Running}} {{.HostConfig.RestartPolicy.Name}}' "$NAME" 2>/dev/null || true)"
case "$state" in
  "true unless-stopped") exit 0 ;;
  "false unless-stopped") exec docker start "$NAME" >/dev/null ;;
esac

# Missing, or an older foreground (`--rm`) container from before this script.
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --restart unless-stopped --network=host \
  -v workshop-pg17-data:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_USER=postgres -e POSTGRES_DB=workshop \
  postgres:17 >/dev/null

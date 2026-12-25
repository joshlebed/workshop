# Database runbook

Workshop and HighScore share one PostgreSQL 17 database: `workshop` in the Supabase Free project
`workshop-prod` (us-east-1). It moved from Neon on 2026-12-25.

## Connections

Supabase needs a different connection for each kind of work. SSM holds all three, and
`scripts/db-url.sh app|readonly|migrate` prints one.

| Use                       | SSM parameter     | Connection                    | Role                |
| ------------------------- | ----------------- | ----------------------------- | ------------------- |
| Lambda, scripts that edit | `db/url`          | Transaction pooler, port 6543 | `workshop_app`      |
| Migrations                | `db/migrate_url`  | Session pooler, port 5432     | `workshop_migrator` |
| Dumps, lookups            | `db/readonly_url` | Session pooler, port 5432     | `workshop_readonly` |

- **Port 6543 can't run migrations or `pg_dump`.** It also returns mismatched rows for pipelined
  queries, so `apps/backend/src/db/client.ts` turns pipelining off. That needs
  `apps/backend/patches/postgres.patch`, which stays out of the root `patches/` because a change
  there forces new iOS builds.
- **Schema changes run as `workshop_migrator`**, which owns the tables. Tables it creates are
  readable and writable by the other two roles automatically. A sequence is not: grant it by hand.
- **Free plan limits:** 500 MB of data and 5 GB of downloads a month. There are no built-in backups.

## Backups

[The backup workflow](../.github/workflows/db-backup.yml) dumps production once a day,
restores the dump in a throwaway Postgres, checks it, and uploads it to the private
`workshop-prod-db-backups` bucket. Dumps last 30 days. The backup's role can't read or delete them.
The `backup-check` job posts to `#workshop-admin` when the newest is over 36 hours old. Each
one downloads the whole database, 8 MB in December 2026. Before a risky migration, take one by hand: `gh workflow run db-backup.yml --ref main`.

Sandboxes load their local database from the latest backup, never from production
(`scripts/devenv/db.sh`).

To restore, download a dump and load it into a **new** database, never over the live one:

```bash
pg_restore --no-owner --no-privileges --exit-on-error -d "$NEW_DATABASE_URL" db.dump
```

## Neon

The old Neon project is idle and holds the data as of 2026-12-25 14:32 UTC, under the schema
`public_moved`. Its connection string is version 2 of `db/url` in SSM
(`aws ssm get-parameter-history`). Going back means applying any newer migrations there, copying the
data back, and renaming the schema to `public`. The scripts that did the move are in Git at `0db4001`.
Deleting the project needs Josh's OK.

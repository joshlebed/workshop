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
- **Read-only scripts** use `DATABASE_URL="$(scripts/db-url.sh readonly)"` and a read-only
  transaction. Never issue `SET default_transaction_read_only` on the API pool. A later API
  request can inherit it and fail with PostgreSQL error `25006`.
- **Schema changes run as `workshop_migrator`**, which owns the tables. Tables it creates are
  readable and writable by the other two roles automatically. A sequence is not: grant it by hand.
- **Free plan limits:** 500 MB of data and 5 GB of downloads a month. There are no built-in backups.

## Downloads

Supabase stops the free plan at 5 GB of downloads a month. Normal use was 70 to 100 MB a day in
late December 2026. Every request and job logs what it read as `db_bytes`, and the daily `db-egress` job
posts to `#workshop-admin` at 70%, at 90%, or when the last week's pace would pass 5 GB. It adds
10 MB a day for backups. It can't see migrations, sandbox copies or scripts, so check the exact figure
in Supabase under Organization → Usage.

To find what is using the most, run this in Logs Insights on `/aws/lambda/workshop-prod-api`:

```text
filter ispresent(db_bytes)
| stats sum(db_bytes) as bytes, count() as requests, avg(db_bytes) as each by coalesce(job, path) as source
| sort bytes desc
```

Then select fewer columns or count in SQL. If it can't wait, pause the backup workflow or upgrade
the Supabase plan.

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

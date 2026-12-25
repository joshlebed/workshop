# Database move runbook (temporary)

Owner: Josh. Moves the shared Workshop and HighScore production database from Neon to one
Supabase Free project, `workshop-prod`, without failing a request. Delete this file,
`apps/backend/src/db/router.ts`, `apps/backend/scripts/db-move.ts` and the `db/standby_url`
parameter after Josh signs off. Keep `apps/backend/patches/postgres.patch`; Supabase's pooler needs it.

**Only run `handoff` against production after Josh's live "go", every time.** Anything else
that changes production needs the approvals in [the admin runbook](admin-runbook.md).

## How it works

1. `ops:db-move pass` copies changed rows while the current database serves everyone.
2. `ops:db-move handoff` holds writes, copies the last changes, compares every changed row,
   and renames the old `public` schema to `public_moved` in one commit. Writers wait and
   then succeed. Requests that only read carry on.
3. The API sees "relation does not exist", confirms the rename, and runs the same statement
   or whole transaction on the other database (`DATABASE_STANDBY_URL`).

The rename is the fence. It stops every role, scheduled job, script and old Lambda container.

## Connections

| Use                         | Supabase connection           | Role                |
| --------------------------- | ----------------------------- | ------------------- |
| Lambda                      | Transaction pooler, port 6543 | `workshop_app`      |
| Migrations, `ops:db-move`   | Session pooler, port 5432     | `workshop_migrator` |
| Dumps and read-only scripts | Session pooler, port 5432     | `workshop_readonly` |

Production data lives in the `workshop` database, never `postgres`. Create it with
`template template0 locale_provider builtin builtin_locale 'C.UTF-8'` so text sorts as it
does on Neon. Scripts that set `default_transaction_read_only` must never use port 6543.

SSM holds each one: `db/url` (Lambda), `db/migrate_url` and `db/readonly_url`. The last two stay
"unset" until the handoff, and `scripts/db-url.sh` then falls back to `db/url`.

## Checking Lambda can use Supabase

Set `DATABASE_STANDBY_URL`, then invoke the `db-shadow` job:

```bash
aws lambda invoke --function-name workshop-prod-api --cli-binary-format raw-in-base64-out \
  --payload '{"job":"db-shadow"}' /dev/stdout
```

It only connects to the standby, so up to 100 can run at once. Add `"compare":true` straight after a
`pass` to run the apps' main reads on both databases and list any that differ.

## Backups

[The backup workflow](../.github/workflows/db-backup.yml) dumps production every hour and after every merge, restores
the dump in a throwaway Postgres, checks it, and uploads it to the private `workshop-prod-db-backups`
bucket. Dumps last 30 days. CI can add dumps but not read or delete them. After the handoff the same
workflow copies Supabase back to Neon on each run, so Neon stays ready. The `backup-check` job posts to
Discord when no run has succeeded for 12 hours.

To restore, download a dump and load it into a **new** database, never over the live one:

```bash
pg_restore --no-owner --no-privileges --exit-on-error -d "$NEW_DATABASE_URL" db.dump
```

## Before the handoff

- The router has run in production for 24 hours with no new 5xx.
- `status` lists nothing under `behind` after a `pass`.
- Schema migrations are on hold from the first copy until sign-off. `pass` refuses to run if
  the two schemas or migration journals differ.
- `DATABASE_STANDBY_URL` is set on Lambda and older containers have drained.
- A backup has been restored and Neon has used at most 94 CU-hours.

## Handoff

1. Start read and write probes for both apps.
2. Run `handoff --confirm=<target host>`. It retries up to five times and prints which
   database is in charge. Any failure before the commit leaves the source in charge.
3. Swap `DATABASE_URL` and `DATABASE_STANDBY_URL` on Lambda and in SSM (`db/url`,
   `db/standby_url`). Wait a minute for older containers to drain.
4. Set `db/migrate_url` and `db/readonly_url` to Supabase's.

If the tool dies, run `status`. The side showing `public_moved` is the old one. If both show
`public`, the source is still in charge.

## Hand-back

Swap `MOVE_SOURCE_URL` and `MOVE_TARGET_URL` and repeat. **Never start before step 3 above has
finished and drained**, or a new container could write to the target too early. Writes made
since the handoff are copied first, so none are lost. Set `db/migrate_url` and `db/readonly_url` back to
"unset" and pause the backup workflow first.

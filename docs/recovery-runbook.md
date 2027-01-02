# Recovery runbook

Flat lookup table for "this thing is broken, what do I do?" Each entry is a symptom you'd
actually see, plus the fix path. Ordered by frequency we've hit them.

For deeper context on _why_ a system is shaped the way it is, see `docs/decisions.md`. For
day-to-day patterns, see `CLAUDE.md`.

---

## TestFlight / iOS

### Symptom: First EAS build says "Distribution Certificate is not validated" and "Credentials are not set up"

**Cause**: A new EAS project has no distribution certificate assigned. The ASC API key
authenticates CI, but eas-cli will not create or choose a missing certificate while
`--non-interactive` is set.

**Fix**:

```bash
cd apps/highscore && npx eas-cli@28.3.1 credentials --platform ios
# → production → Build Credentials → All
# → reuse the valid team certificate; create HighScore + HighScoreShare profiles
# → do NOT delete/revoke Workshop's certificate
gh workflow run testflight-highscore.yml --ref main --field force=true
```

### Symptom: TestFlight build fails with "Provisioning profile doesn't include the X capability"

**Cause**: A capability got added/removed on the App ID in the Apple Developer Portal, which
invalidates existing provisioning profiles. EAS sometimes detects this and regenerates,
sometimes doesn't (cached profile reference).

**Fix**:

```bash
cd apps/workshop && npx eas-cli@latest credentials --platform ios
# → production
# → Build Credentials: Manage everything needed to build your project
# → Provisioning Profile: Delete one from your project
# → confirm
```

Then trigger a fresh build:

```bash
gh workflow run testflight.yml --ref main --field force=true
```

EAS sees no valid profile, regenerates with the current capabilities. Build proceeds.

### Symptom: EAS Build succeeded but Submit failed with "Failed to create worker instance" or hangs 10+ min

**Cause**: EAS free-tier submission worker pool is congested. Apple-side (App Store Connect)
might also be flaky.

Both TestFlight workflows use auto-submit. There is no separate GitHub submit
job to retry. Check the EAS submission and App Store Connect before rebuilding.
For a finished IPA, see [submission recovery](ios-deploy-pipeline.md#asc-submit-queue-stuck-ipa-fine-downstream-broken).

### Symptom: Build fails with "ASC API key required in non-interactive mode"

**Cause**: The EAS-managed App Store Connect API key was set up for `submit` only and isn't
registered for `build`-side credential operations (regenerating provisioning profiles in CI).

**Fix**:

```bash
cd apps/workshop && npx eas-cli@latest credentials --platform ios
# → production → App Store Connect: Manage your API Key
# → Set up an App Store Connect API Key for your project
# → reuse the existing ADMIN-role key, or create a new one in App Store Connect
```

See `docs/manual-setup.md` §5 for the full runbook.

### Symptom: Apple Developer Portal API returns 5xx during `eas credentials`

**Cause**: Apple's portal has occasional outages. EAS retries 3× with 3s backoff (~9s total)
and then fails.

**Fix**: Wait 5-10 minutes, retry the same `eas credentials` command. Recovery is usually
quick. Apple doesn't have a machine-readable status; the outage is transparent.

### Symptom: TestFlight workflow run is stuck `in_progress` for 30+ min

**Cause**: The workflow's `eas build --auto-submit --wait` (in the old single-job
implementation) or `eas submit --wait` (current split) is waiting for an EAS submission
that's queued indefinitely. The `concurrency: testflight, cancel-in-progress: false`
setting blocks new pushes from preempting it.

**Fix**:

```bash
gh run cancel <run-id>
```

This frees the GitHub Actions runner and the concurrency lock; queued runs proceed. The
EAS build itself keeps running on EAS's servers regardless — cancelling the workflow only
stops the GitHub runner from waiting for it.

If you also want to clear the queued submissions, cancel them in the EAS dashboard
(submissions page → "Cancel").

### Symptom: TestFlight build fingerprint check skips when it shouldn't

**Cause**: The `ios-fp-<hash>` git tag for the current fingerprint already exists. `testflight.yml`
treats this as "already built, no work needed" and exits.

**Fix**: Force a build via workflow_dispatch:

```bash
gh workflow run testflight.yml --ref main --field force=true
```

If you also want to delete the stale tag (rare; usually leave it):

```bash
git tag -d ios-fp-<hash>
git push origin :refs/tags/ios-fp-<hash>
```

---

## Backend / Lambda

### Symptom: Lambda env var seems wrong even after `aws ssm put-parameter`

**Cause**: Lambda env vars are baked at `terraform apply` time, not at SSM-update time.
Updating an SSM parameter directly doesn't propagate to running Lambda containers — you have
to refresh the function configuration.

**Fix**:

```bash
cd infra && AWS_PROFILE=workshop-prod terraform apply
```

Terraform reads the live SSM values and re-applies the Lambda function configuration with
them. Brief sub-second blip on in-flight requests; existing connections are killed.

Verify the update status without printing credentials:

```bash
AWS_PROFILE=workshop-prod aws lambda get-function-configuration \
  --function-name workshop-prod-api --query 'LastUpdateStatus'
```

### Symptom: Lambda /health returns 503 or 5xx after deploy

**Cause**: Migration job didn't finish before the Lambda code went live; or a Drizzle
migration is partially applied.

Check the migration logs and compare the live public schema and Drizzle journal
with `apps/backend/drizzle/*.sql` and `meta/_journal.json`. Check the AWS account
before connecting. [Take a backup](database-runbook.md) before recovery. The April baseline
was specific to a missing journal on the original schema. Never replay it against
a partially migrated database. Reconcile the first divergent migration before a
retry, then verify `/health` and the error logs.

```bash
AWS_PROFILE=workshop-prod ./scripts/logs.sh --since 10m --filter error
AWS_PROFILE=workshop-prod ./scripts/db-connect.sh
# psql> select * from drizzle.__drizzle_migrations order by created_at;
```

### Symptom: Clients discard requests or reject responses

**Signal**: `POST /v1/client/diagnostics` logs one `client diagnostics` line per
coalesced report. `stale_request` counts bearer requests discarded after an account
change or session expiry. Check for a spike around sign-out or impersonation.
`invalid_response` counts 2xx bodies that
the client schema rejected, so look for a contract mismatch between the server
and that app version. `repaired_response` counts 2xx bodies the client kept
after dropping a row or replacing a value it could not read. The screen still
worked, but the same kind of mismatch caused it. Lines carry only counters, `client`, `platform` and a
validated `app_version`. Each run sends at most three reports and stops after a
failed send. These public reports are best effort. A client can send false counts or
close before it reports. Use the ordinary API request log to check actual HTTP failures.

In CloudWatch Logs Insights, select the production backend Lambda log group:

```sql
filter msg = "client diagnostics"
| stats sum(stale_request) as discarded_requests, sum(invalid_response) as schema_rejections,
    sum(repaired_response) as schema_repairs,
    count(*) as reports by bin(1h), client, platform, app_version
| sort discarded_requests desc, schema_rejections desc
```

For server errors by runtime, run a separate query.

```sql
filter kind = "request" and status >= 500
| stats count(*) as failures by bin(1h), client, platform, app_version
| sort failures desc
```

Rejected reports appear as `request` lines with `path = "/v1/client/diagnostics"`
and status 400 or 429.

### Symptom: Terraform reports "Error acquiring the state lock"

Check the Terraform workflow and local operators for active writers. Wait for them.
If a terminated run left a stale lock, initialize with `bash scripts/terraform-init.sh`
and run `terraform -chdir=infra force-unlock <lock-id>` with the ID from the error.
Do not disable locking. For missing state, stop writers and follow [the S3 recovery procedure](../infra/README.md).

---

## CI / GitHub Actions

### Symptom: Change detection fails with "Resource not accessible by integration"

**Cause**: The `permissions:` block on the workflow doesn't grant `pull-requests: read`.
By default workflows only have `contents: read` on PR events; the composite action enumerates changed files.

**Fix**: Add to the relevant job:

```yaml
permissions:
  contents: read
  pull-requests: read
```

### Symptom: A docs-only PR starts every job

This is expected. Each job calls `.github/actions/detect-changes` after checkout.
Inspect the file list and filter outputs if the expensive steps ran. The Quality
gate must still report its result on every PR.

---

## Web / Cloudflare Pages

### Symptom: Web sign-in fails with "Invalid audience" / 401 from Lambda

**Cause**: The CF Pages env vars don't match the SSM values the Lambda is using. Most
common after rotating an OAuth client ID and forgetting to update CF Pages.

**Fix**: Cross-check the audience values:

```bash
# Lambda side (from SSM)
AWS_PROFILE=workshop-prod aws lambda get-function-configuration \
  --function-name workshop-prod-api \
  --query 'Environment.Variables.{APPLE:APPLE_SERVICES_ID,GIOS:GOOGLE_IOS_CLIENT_ID,GWEB:GOOGLE_WEB_CLIENT_ID}'

# Web side: Cloudflare dashboard → Pages → workshop → Settings → Variables and Secrets
```

If they differ, follow the rotation playbook in `docs/manual-setup.md` §10.1.

### A Pages check finishes immediately or a deployment is missing

Cloudflare builds each app from Git. A change confined to HighScore should skip
Workshop and vice versa. Shared packages, lockfiles and unknown inputs trigger both.
The delivery workflow still checks both production domains for raster OG images
and Apple association files when it runs.

Compare each project's **Settings → Build → Build watch paths** with the verifier's
rules. Paths are relative to the repository root even for HighScore. A single
`*` spans nested directories and exclusions take precedence.

```bash
node --input-type=module -e 'import { WATCH_PATHS } from "./scripts/pages-delivery.mjs"; console.log(JSON.stringify(WATCH_PATHS, null, 2))'
node scripts/pages-delivery.mjs replay --limit 40
```

Investigate any marker mismatch before narrowing paths. A missing historical
marker gives no evidence either way. Deploy the verifier change before narrowing
the matching project's paths. To roll back, restore include `*` and clear exclusions
in Pages first, then switch that project's `WATCH_MODE` to `broad`. Verify the next
affected push against its production domain.

Both build commands start with `pnpm install --frozen-lockfile`. Keep
`SKIP_DEPENDENCY_INSTALL=1` in preview and production to skip Pages' automatic
install. If that explicit install is ever removed, remove the variable first.
The web export runs with `EXPO_OFFLINE=1` and `EXPO_NO_TELEMETRY=1`. These flags
apply to Expo CLI during export. The frozen install still fetches packages.

---

## Local dev

### Symptom: `pnpm dev` fails because Postgres container doesn't start

**Cause**: Docker Desktop isn't running, or port 5432 is already taken.

**Fix**:

```bash
# Verify Docker
docker ps

# Check port
lsof -ti:5432

# Kill anything holding 5432
lsof -ti:5432 | xargs kill 2>/dev/null

# Restart
pnpm dev
```

### Symptom: Niteshift sandbox web preview returns 403 on POST/PATCH/DELETE

**Cause**: The Niteshift preview proxy rejects unauthenticated CORS preflights from
mismatched origins.

**Fix**: This is handled by `packages/api-client/src/config.ts` — it derives the API URL from
`window.location` on web so the origin matches. If you've broken that derivation, restore
same-origin `/api` routing and verify the Metro proxy points at the backend.

---

## When this runbook can be deleted

When all entries above either:

1. Have happened so rarely (less than 1×/year) that the cost of keeping the entry exceeds the
   savings from the entry, or
2. Have been refactored out by code/infra changes (e.g. the EAS submission queue contention
   stops being an issue if we move to a paid tier).

Until then, leave it in place and add new entries as new symptom classes appear. The
threshold for adding a new entry: "I'd kick myself if a future agent re-derived this fix path
from scratch." Each entry should save a future agent at least 15 minutes of triage.

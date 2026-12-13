# Production Terraform

GitHub Actions runs Terraform against one AWS account in us-east-1. State lives in the
private versioned bucket `workshop-prod-tfstate-<account>` at `workshop-prod/terraform.tfstate`.
Terraform 1.10+ locks the adjacent `.tflock` object. Use the version in `.mise.toml`.
The bucket is outside this stack so changes to the stack cannot remove its state.

## Working locally

From the repo root, sign in with AWS SSO and initialize against the existing state.

```bash
aws sso login --profile workshop-prod
export AWS_PROFILE=workshop-prod
bash scripts/terraform-init.sh
terraform -chdir=infra state list
```

The initializer reconfigures old checkouts without copying the former backend.
Do not migrate a stale local or HCP snapshot over S3. For a plan, set
`TF_VAR_niteshift_external_id` privately and read the current values from SSM
in the same shell with tracing disabled.

```bash
export TF_VAR_session_secret="$(aws ssm get-parameter --name /workshop-prod/session_secret --with-decryption --query Parameter.Value --output text)"
export TF_VAR_database_url="$(aws ssm get-parameter --name /workshop-prod/db/url --with-decryption --query Parameter.Value --output text)"
terraform -chdir=infra plan
unset TF_VAR_session_secret TF_VAR_database_url TF_VAR_niteshift_external_id
```

State and plans contain production secrets. Never post them in logs, artifacts or tickets.
CI applies infrastructure changes on merge. See [recovery](../docs/recovery-runbook.md) for stale locks.

## One-time transition from HCP

HCP suspended service before state could be exported. The [last successful apply](https://github.com/joshlebed/workshop/actions/runs/48181579855)
listed 74 AWS resources and a local password generator. The inventory in
`scripts/state-recovery/resources.txt` uses the provider import IDs for those resources.
The signing key already exists in SSM and must stay unchanged.

1. Freeze infrastructure merges while the cutover runs. The first import stopped before
   publication because the Lambda sensitivity flag deferred the deploy policy calculation.
   Only the push replacing that import guard retries the inventory on the main runner.
   Every IAM resource must plan as unchanged. A private temporary directory
   holds local state. No resource plan is applied. Unexpected changes stop publication.
2. The runner creates a dedicated bucket, blocks public access, requires HTTPS and enables
   encryption and versioning. It writes the snapshot conditionally, verifies the readback,
   initializes S3 and checks the API. The plan role can list the bucket, read state and
   manage the lock. The main apply role can write state.
3. Check the run and dispatch the Terraform plan on main. Verify the inventory and
   review drift before resuming merges. Remove the recovery path after verification.
   Retire the old token and archive the old workspace once accessible.

On failure, stop further infrastructure changes. If no bucket was created, fix the cause
and retry the original main run. If the bucket exists, inspect its versions before any
recovery. The bootstrap refuses to reuse a bucket. Restore a verified previous version
as a new current version only with writers stopped and operator approval. Never initialize
a blank replacement stack.

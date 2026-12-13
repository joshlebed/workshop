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

## State recovery

The [December 2026 import](https://github.com/joshlebed/workshop/actions/runs/49053964717)
reconstructed all 74 AWS resources and preserved the signing key in SSM. The
[original inventory and bootstrap](https://github.com/joshlebed/workshop/tree/28a92d584c0bcf860a7560e3d62d454ce4445955/scripts/state-recovery)
are historical records. They do not track changes since the migration.

The bucket blocks public access, requires HTTPS and uses server-side encryption and
versioning. Its policy allows the plan role to list the bucket, read state and manage
the adjacent lock. Only the main apply role writes state in CI.

If initialization fails, stop infrastructure merges and check AWS identity and S3
permissions before assuming state is missing. Inspect the object's version history
and compare the last successful apply with the candidate snapshot in a private
directory. With writers stopped and operator approval, restore a verified version
as a new current version. Never initialize a blank replacement stack.

Run the initializer, verify the resource inventory and API outputs, and dispatch the
Terraform workflow on main for a plan before resuming merges. Review the plan for
unexpected additions, replacements and deletions.

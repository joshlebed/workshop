#!/usr/bin/env bash
# One-time recovery when HCP cannot export state. Never apply a resource plan.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
case "${1:-}" in
  --rehearse) publish=false ;; # sandbox session policy denies IAM and Budgets
  --publish) publish=true ;;
  *) echo "Choose --rehearse or --publish" >&2; exit 2 ;;
esac
: "${TF_VAR_niteshift_external_id:?missing external ID}"
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT
unset TF_DATA_DIR TF_WORKSPACE TF_LOG TF_LOG_PATH
export TF_IN_AUTOMATION=true TF_INPUT=false
account=$(aws sts get-caller-identity --query Account --output text)
bucket="workshop-prod-tfstate-$account"
key=workshop-prod/terraform.tfstate
# Never use the live backend or copy a developer's state, variables or .terraform.
for src in infra/*.tf; do
  [[ $src == infra/backend.tf ]] || cp "$src" "$work/"
done
cp infra/.terraform.lock.hcl "$work/"
tf() { terraform -chdir="$work" "$@"; }
# Both import output and diagnostics can contain secrets. Only addresses, action
# names and counts may reach the public runner, even on failure.
step=init
trap 'echo "Recovery failed during $step. No raw Terraform logs published." >&2' ERR
tf init -lockfile=readonly -no-color >"$work/init.log" 2>&1
count=0
while read -r addr id; do
  if ! "$publish" && [[ $addr == aws_iam_* || $addr == aws_budgets_* ]]; then continue; fi
  step="import $addr"
  tf import -no-color "$addr" "${id//ACCOUNT/$account}" >"$work/import.log" 2>&1
  count=$((count+1))
  if (( count % 10 == 0 )); then echo "$count imported"; fi
done <scripts/state-recovery/resources.txt
step="verify imported addresses"
tf state list | grep '^aws_' | sort >"$work/actual"
cut -d' ' -f1 scripts/state-recovery/resources.txt | sort >"$work/expected"
if ! "$publish"; then
  sed -i -E '/^aws_(iam_|budgets_)/d' "$work/expected"
fi
diff "$work/expected" "$work/actual"
echo "$count AWS resources matched the last successful deployment"
if "$publish"; then
  test "$count" = 74
  step="refresh outputs"
  tf apply -refresh-only -auto-approve -no-color >"$work/refresh.log" 2>&1
else
  test "$count" = 54
  # The sandbox cannot import IAM. Supply the two known role ARNs in the
  # rehearsal copy so Lambda and schedules can be compared with live AWS.
  sed -i -E "s@aws_iam_role\.(lambda|scheduler)\.arn@\"arn:aws:iam::$account:role/workshop-prod-\1\"@g" "$work"/*.tf
fi
step="check production plan"
tf plan -refresh="$publish" -no-color -out=check.tfplan >"$work/check.log" 2>&1
tf show -json check.tfplan >"$work/check.json"
jq -r --argjson publish "$publish" '.resource_changes[] |
  select(.mode=="managed" and .change.actions!=["no-op"]) |
  select($publish or (.type | test("^aws_(iam_|budgets_)") | not)) |
  [.address, (.change.actions | join(","))] | @tsv' "$work/check.json"
jq -e --argjson publish "$publish" -f scripts/state-recovery/check.jq "$work/check.json" >/dev/null
echo "No changes to imported AWS resources required"
if ! "$publish"; then exit 0; fi
step="verify live API and signing key"
test "$(tf output -raw lambda_function_name)" = workshop-prod-api
test "$(tf output -raw api_url)" = https://flaqpucm3f.execute-api.us-east-1.amazonaws.com
jq -e 'any(.resources[]; .type=="aws_lambda_function" and .name=="api" and
  .instances[0].attributes.environment[0].variables.SESSION_SECRET==env.TF_VAR_session_secret)' "$work/terraform.tfstate" >/dev/null
step="bootstrap S3"
bash scripts/state-recovery/bootstrap.sh "$account"
step="publish state"
aws s3api put-object --bucket "$bucket" --key "$key" --body "$work/terraform.tfstate" \
  --if-none-match '*' --server-side-encryption AES256 >/dev/null
aws s3api get-object --bucket "$bucket" --key "$key" "$work/readback" >/dev/null
cmp "$work/terraform.tfstate" "$work/readback"
echo "S3 state verified. No AWS resource plan was applied."

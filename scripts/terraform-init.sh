#!/usr/bin/env bash
# Always initialize against existing production state. S3 otherwise accepts a
# missing key as a new stack, which would plan to create production again.
set -euo pipefail
cd "$(dirname "$0")/../infra"
account=$(aws sts get-caller-identity --query Account --output text)
bucket=workshop-prod-tfstate-$account
[[ ${TF_WORKSPACE:-default} == default ]]
aws s3api head-object --bucket "$bucket" --key workshop-prod/terraform.tfstate \
  --expected-bucket-owner "$account" >/dev/null
terraform init -input=false -reconfigure -lockfile=readonly -backend-config="bucket=$bucket"
test "$(terraform workspace show)" = default
# Reject empty or unrelated state even if the bucket and key exist.
terraform state list | grep -Fx 'aws_lambda_function.api' >/dev/null

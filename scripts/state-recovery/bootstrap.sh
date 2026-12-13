#!/usr/bin/env bash
# The state bucket is separate from the stack it protects. Run once from
# recover.sh, after checking all imports. Never reconfigure an existing bucket.
set -euo pipefail
account=${1:?AWS account}
bucket=workshop-prod-tfstate-$account
key=workshop-prod/terraform.tfstate
reader="arn:aws:iam::$account:role/workshop-prod-github-actions"
arn="arn:aws:s3:::$bucket"
existing=$(aws s3api list-buckets --query "Buckets[?Name=='$bucket'].Name" --output text)
if [[ -n $existing ]]; then
  echo "State bucket already exists. Refusing to bootstrap again." >&2
  exit 1
fi
aws s3api create-bucket --region us-east-1 --bucket "$bucket" --object-ownership BucketOwnerEnforced >/dev/null
s3() { aws s3api "$@" --expected-bucket-owner "$account" --bucket "$bucket" >/dev/null; }
s3 put-public-access-block --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
s3 put-bucket-encryption --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
s3 put-bucket-versioning --versioning-configuration Status=Enabled
# PR plans can read state and acquire the native Terraform lock. Only the
# existing main-only apply role needs to write state in CI.
s3 put-bucket-policy --policy "$(cat <<POLICY
{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect":"Deny","Principal":"*","Action":"s3:*","Resource":["$arn","$arn/*"],
     "Condition":{"Bool":{"aws:SecureTransport":"false"}}},
    {"Effect":"Allow","Principal":{"AWS":"$reader"},"Action":"s3:ListBucket","Resource":"$arn"},
    {"Effect":"Allow","Principal":{"AWS":"$reader"},"Action":"s3:GetObject","Resource":"$arn/$key"},
    {"Effect":"Allow","Principal":{"AWS":"$reader"},"Action":["s3:GetObject","s3:PutObject","s3:DeleteObject"],
     "Resource":"$arn/$key.tflock"}
  ]
}
POLICY
)"
test "$(aws s3api get-bucket-versioning --bucket "$bucket" --query Status --output text)" = Enabled

terraform {
  # scripts/terraform-init.sh supplies the account-specific bucket.
  backend "s3" {
    key          = "workshop-prod/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}

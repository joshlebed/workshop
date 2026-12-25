# Dated database dumps, written once a day by .github/workflows/db-backup.yml.
# Supabase's free plan keeps no backups, so these are the only copy outside the
# database provider. They hold all user data: the bucket is private, and dumps
# expire after 30 days, which is also how long a deleted account can linger here.
resource "aws_s3_bucket" "db_backups" {
  bucket = "${local.prefix}-db-backups-${data.aws_caller_identity.current.account_id}"

  # Removing this bucket is a deliberate, manual act.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "db_backups" {
  bucket = aws_s3_bucket.db_backups.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# CI can add dumps but not read or delete them. Versioning means an overwrite
# can't destroy one either.
resource "aws_s3_bucket_versioning" "db_backups" {
  bucket = aws_s3_bucket.db_backups.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "db_backups" {
  bucket = aws_s3_bucket.db_backups.id

  rule {
    id     = "expire-backups"
    status = "Enabled"

    filter {}

    # Current for 23 days, then recoverable for 7 more: 30 in all.
    expiration {
      days = 23
    }

    noncurrent_version_expiration {
      noncurrent_days = 7
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  depends_on = [aws_s3_bucket_versioning.db_backups]
}

resource "aws_iam_role_policy" "github_db_backups" {
  name = "${local.prefix}-github-db-backups"
  role = aws_iam_role.github_actions.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "AddDatabaseBackups"
      Effect   = "Allow"
      Action   = ["s3:PutObject"]
      Resource = "${aws_s3_bucket.db_backups.arn}/dumps/*"
    }]
  })
}

# Looks from outside GitHub, which can delay or drop the backup's own schedule.
resource "aws_scheduler_schedule" "backup_check" {
  name        = "${local.prefix}-backup-check"
  description = "Warn when no database backup has succeeded for 36 hours"

  schedule_expression          = "cron(30 0/12 * * ? *)"
  schedule_expression_timezone = "UTC"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.api.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ job = "backup-check" })

    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }
}

# After the daily digest, so its reads are in the total.
resource "aws_scheduler_schedule" "db_egress" {
  name        = "${local.prefix}-db-egress"
  description = "Warn before Supabase's monthly download limit"

  schedule_expression          = "cron(5 12 * * ? *)"
  schedule_expression_timezone = "UTC"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.api.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ job = "db-egress" })

    retry_policy {
      maximum_retry_attempts       = 0
      maximum_event_age_in_seconds = 300
    }
  }
}

resource "aws_cloudwatch_log_group" "lambda" {
  name = "/aws/lambda/${local.prefix}-api"
  # 1 year so per-request telemetry (platform / app_version / user_agent / user)
  # supports quarter-over-quarter analysis. At current volume (~3 MB/mo) a year
  # of retention is ~36 MB — well inside the CloudWatch Logs always-free tier
  # (5 GB ingest + 5 GB storage/mo), so this stays $0.
  retention_in_days = 365
}

resource "aws_iam_role" "lambda" {
  name = "${local.prefix}-lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_basic" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# A tiny placeholder zip so `terraform apply` succeeds before the first CI
# deploy uploads real code. CI runs `aws lambda update-function-code` after.
data "archive_file" "placeholder" {
  type        = "zip"
  output_path = "${path.module}/.placeholder.zip"
  source {
    content  = "exports.handler = async () => ({ statusCode: 503, body: JSON.stringify({ error: 'not deployed yet' }) });"
    filename = "lambda.js"
  }
}

resource "aws_lambda_function" "api" {
  function_name = "${local.prefix}-api"
  role          = aws_iam_role.lambda.arn
  runtime       = "nodejs24.x"
  handler       = "lambda.handler"
  # Lambda CPU scales with memory (1,769 MB = 1 vCPU): 512 MB bought 0.29 vCPU,
  # which is what made a request's own CPU work — zod, JSON, the game-code
  # sandbox start, cold init — the floor under every score post and games-list
  # read (prod p50 for the dry-run preview was 318 ms around 45 ms of actual
  # work). 1024 MB is ~0.58 vCPU; billing is per GB-second, so a request that
  # finishes in proportionally less time costs about the same.
  memory_size = 1024
  timeout     = 15

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256

  environment {
    # sensitive(): the whole map prints as "(sensitive value)" in a plan,
    # even when state holds a value that isn't marked sensitive (set by
    # hand, or imported). Plan and apply logs are public; an OpenAI key
    # leaked through this map in Oct 2026.
    variables = sensitive({
      STAGE                                = "prod"
      DATABASE_URL                         = aws_ssm_parameter.db_url.value
      DATABASE_STANDBY_URL                 = aws_ssm_parameter.db_standby_url.value
      SESSION_SECRET                       = aws_ssm_parameter.session_secret.value
      APPLE_BUNDLE_ID                      = aws_ssm_parameter.apple_bundle_id.value
      APPLE_SERVICES_ID                    = aws_ssm_parameter.apple_services_id.value
      APPLE_TEAM_ID                        = aws_ssm_parameter.apple_team_id.value
      APPLE_KEY_ID                         = aws_ssm_parameter.apple_key_id.value
      APPLE_PRIVATE_KEY                    = aws_ssm_parameter.apple_private_key.value
      GOOGLE_IOS_CLIENT_ID                 = aws_ssm_parameter.google_ios_client_id.value
      GOOGLE_WEB_CLIENT_ID                 = aws_ssm_parameter.google_web_client_id.value
      TMDB_API_KEY                         = aws_ssm_parameter.tmdb_api_key.value
      GOOGLE_BOOKS_API_KEY                 = aws_ssm_parameter.google_books_api_key.value
      TYPESAFE_API_KEY                     = aws_ssm_parameter.typesafe_api_key.value
      OPENAI_API_KEY                       = aws_ssm_parameter.openai_api_key.value
      ENABLE_GAMES                         = "1"
      GAME_RECOGNITION                     = var.game_recognition
      GAME_CODE_PARSING                    = var.game_code_parsing
      GAME_TEACH                           = var.game_teach
      SPOTIFY_CLIENT_ID                    = aws_ssm_parameter.spotify_client_id.value
      SPOTIFY_CLIENT_SECRET                = aws_ssm_parameter.spotify_client_secret.value
      DISCORD_NOTIFY_WEBHOOK_URL           = aws_ssm_parameter.discord_notify_webhook_url.value
      DISCORD_HIGHSCORE_ALERTS_WEBHOOK_URL = aws_ssm_parameter.discord_highscore_alerts_webhook_url.value
      DISCORD_HIGHSCORE_USAGE_WEBHOOK_URL  = aws_ssm_parameter.discord_highscore_usage_webhook_url.value
      DISCORD_BOT_CONFIG_PARAM             = aws_ssm_parameter.discord_bot_config.name
      NEON_API_KEY_PARAM                   = local.neon_api_key_param
      NEON_PROJECT_ID                      = local.neon_project_id
      IMAGE_BUCKET                         = aws_s3_bucket.images.bucket
      LOG_LEVEL                            = "info"
    })
  }

  # CI always replaces the code; ignore it so `terraform apply` doesn't
  # revert a newer deploy.
  lifecycle {
    ignore_changes = [
      filename,
      source_code_hash,
    ]
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

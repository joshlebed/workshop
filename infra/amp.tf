# Amp (ampcode.com) orbs: an experimental second cloud dev environment beside
# Niteshift (see CLAUDE.md → "Amp orbs"). Orbs get AWS credentials the same
# way GitHub Actions does — OIDC, no stored keys: inside an orb,
# `amp orb id-token --audience workshop-prod-aws --subject-scope project`
# mints a short-lived JWT, and scripts/amp-aws-credentials.sh trades it for
# this role via sts:AssumeRoleWithWebIdentity.
#
# Parity with the Niteshift role (infra/niteshift.tf): AdministratorAccess,
# minus the surfaces Niteshift's *session policy* denies. Amp has no such
# session layer, so the deny lives on the role itself.
#
# Trust is pinned to one Amp project. Project-scoped tokens are the only kind
# `.agents/setup` can mint, so setup and threads share the identity.

locals {
  amp_oidc_host  = "ampcode.com/api/workload-identity"
  amp_audience   = "${local.prefix}-aws"
  amp_project_id = "3fae4915-c76f-4b80-85a5-ae87a1ccb44c" # joshlebed/workshop (private)
  amp_user_id    = "user_01M9BFDFCR3TCQGPHHQYDGQV06"      # joshlebed@gmail.com
}

resource "aws_iam_openid_connect_provider" "amp" {
  url            = "https://${local.amp_oidc_host}"
  client_id_list = [local.amp_audience]
}

data "aws_iam_policy_document" "amp_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.amp.arn]
    }

    # IAM only evaluates aud and sub for a custom OIDC provider; both are
    # required so a token minted for another service or project can't assume.
    condition {
      test     = "StringEquals"
      variable = "${local.amp_oidc_host}:aud"
      values   = [local.amp_audience]
    }

    # The project is personal, so a token minted inside a thread with
    # `--subject-scope project` carries sub = "user:<owner>:project:<id>"
    # (observed 2026-12-08); `.agents/setup` mints the bare project form.
    # IAM can't match the custom project_id claim, so list both exact subs.
    condition {
      test     = "StringEquals"
      variable = "${local.amp_oidc_host}:sub"
      values = [
        "project:${local.amp_project_id}",
        "user:${local.amp_user_id}:project:${local.amp_project_id}",
      ]
    }
  }
}

resource "aws_iam_role" "amp" {
  name                 = "${local.prefix}-amp"
  assume_role_policy   = data.aws_iam_policy_document.amp_assume.json
  description          = "Assumed via OIDC by Amp orbs for the private joshlebed/workshop Amp project. Same effective access as the niteshift role."
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "amp_admin" {
  role       = aws_iam_role.amp.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

# Mirrors Niteshift's session policy: everything operational, nothing
# identity-, org- or billing-mutating.
data "aws_iam_policy_document" "amp_deny" {
  statement {
    effect = "Deny"
    actions = [
      "iam:*",
      "organizations:*",
      "account:*",
      "billing:*",
      "budgets:*",
      "ce:*",
      "cur:*",
      "support:*",
      "trustedadvisor:*",
      "aws-portal:*",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "amp_deny" {
  name   = "niteshift-parity-deny"
  role   = aws_iam_role.amp.id
  policy = data.aws_iam_policy_document.amp_deny.json
}

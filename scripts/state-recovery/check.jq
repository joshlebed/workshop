# The only value changes allowed on import are two Terraform-only defaults
# for SNS. A sensitive flag added to the Lambda env can report an update
# even when every before/after value is identical. Never emit those values.
def bookkeeping:
  .change.actions == ["update"] and
  ([.change.after_unknown | .. | booleans | select(.)] | length == 0) and
  ((.address == "aws_lambda_function.api" and .change.before == .change.after) or
    (.type == "aws_sns_topic_subscription" and
      ((.change.before | del(.confirmation_timeout_in_minutes,.endpoint_auto_confirms)) ==
       (.change.after | del(.confirmation_timeout_in_minutes,.endpoint_auto_confirms)))));
[.resource_changes[] | select(.mode == "managed") |
  select($publish or (.type | test("^aws_(iam_|budgets_)") | not))] as $resources |
($resources | length) == (if $publish then 74 else 54 end) and
all($resources[]; .change.actions == ["no-op"] or bookkeeping)

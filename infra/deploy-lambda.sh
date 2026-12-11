#!/usr/bin/env bash
# Deploys Awaaz Order to AWS Lambda + Function URL. Run from the repo root in AWS CloudShell (or anywhere with the AWS CLI + Node 18+).
#   bash infra/deploy-lambda.sh <OWNER_PIN> [BEDROCK_MODEL_ID]
# Env overrides: AWS_REGION (default: CloudShell region or ap-southeast-2), STACK (default awaaz-order), USE_TRANSCRIBE (default false),
#                TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN, RESEED=true to overwrite the synthetic data.
set -euo pipefail
PIN="${1:?usage: bash infra/deploy-lambda.sh <OWNER_PIN> [BEDROCK_MODEL_ID]}"
MODEL="${2:-au.anthropic.claude-haiku-4-5-20251001-v1:0}"
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-ap-southeast-2}}"
STACK="${STACK:-awaaz-order}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> 1/4 CloudFormation stack $STACK in $REGION (S3, DynamoDB, IAM role, Lambda, Function URL)"
aws cloudformation deploy --region "$REGION" --stack-name "$STACK" --template-file "$ROOT/infra/lambda.yaml" \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  --parameter-overrides OwnerPin="$PIN" BedrockModelId="$MODEL" UseTranscribe="${USE_TRANSCRIBE:-false}" \
    TwilioAccountSid="${TWILIO_ACCOUNT_SID:-}" TwilioAuthToken="${TWILIO_AUTH_TOKEN:-}"

out() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
FN="$(out FunctionName)"; BUCKET="$(out AudioBucketName)"; TABLE="$(out TableName)"; URL="$(out AppUrl)"; HOOK="$(out WhatsAppWebhookUrl)"

echo "==> 2/4 Building the code package"
BUILD="$(mktemp -d)"
cp -r "$ROOT/server.js" "$ROOT/lambda.js" "$ROOT/package.json" "$ROOT/package-lock.json" "$ROOT/src" "$ROOT/public" "$ROOT/scripts" "$BUILD/"
mkdir -p "$BUILD/data" && cp "$ROOT/data/seed.json" "$BUILD/data/"
(cd "$BUILD" && npm ci --omit=dev --no-audit --no-fund --loglevel=error && rm -f /tmp/awaaz-order.zip && zip -qr /tmp/awaaz-order.zip . -x "scripts/*")
ls -lh /tmp/awaaz-order.zip | awk '{print "    package:", $5}'

echo "==> 3/4 Uploading code to Lambda $FN"
aws lambda update-function-code --region "$REGION" --function-name "$FN" --zip-file fileb:///tmp/awaaz-order.zip --output text --query LastUpdateStatus >/dev/null
aws lambda wait function-updated --region "$REGION" --function-name "$FN"

echo "==> 4/4 Seeding synthetic data into DynamoDB and checking Bedrock"
(cd "$BUILD" && AWS_REGION="$REGION" STORE=dynamo DYNAMO_TABLE="$TABLE" S3_BUCKET="$BUCKET" USE_BEDROCK=true BEDROCK_MODEL_ID="$MODEL" \
  RESEED="${RESEED:-false}" SKIP_BUCKET=true node scripts/setup-aws.js) || true

echo
curl -s -o /dev/null -w "    health check: HTTP %{http_code}\n" "${URL}healthz" || true
echo "App URL (PIN protected):  $URL"
echo "Twilio webhook (POST):    $HOOK"

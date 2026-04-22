# Serverless Update Deployment

How to redeploy the Galaxy Map app to its existing AWS serverless infrastructure after code changes. Use this doc for routine updates; see `AWS-PROJECT-DEPLOYMENT.md` for first-time setup.

---

## Deployed resources

| Resource | Value |
|---|---|
| DynamoDB table | `GalaxyMapSystems` |
| Lambda function | `GalaxyMapAPI` |
| IAM role | `GalaxyMapLambdaRole` |
| API Gateway ID | `awbivenbgc` |
| API Gateway URL | `https://awbivenbgc.execute-api.us-east-1.amazonaws.com` |
| S3 bucket | `galaxy-map-frontend-542` |
| Frontend URL | `http://galaxy-map-frontend-542.s3-website-us-east-1.amazonaws.com` |
| Region | `us-east-1` |

---

## Prerequisites

```bash
# Authenticate the CLI
aws sts get-caller-identity   # should succeed

# Shared env vars used below
export API_URL="https://awbivenbgc.execute-api.us-east-1.amazonaws.com"
export BUCKET="galaxy-map-frontend-542"
export REGION="us-east-1"
```

---

## Which part changed?

| Change scope | Redeploy steps |
|---|---|
| Frontend only (`galaxy-map/src/**`, CSS, assets, `index.html`) | [Frontend redeploy](#frontend-redeploy) |
| Backend only (`backend/lambda/index.mjs`) | [Lambda redeploy](#lambda-redeploy) |
| Lambda dependencies (`backend/lambda/package.json`) | [Lambda redeploy with deps](#lambda-redeploy-with-deps) |
| New / removed / renamed API route | [Lambda redeploy](#lambda-redeploy) **plus** [API Gateway route sync](#api-gateway-route-sync) |
| Lambda IAM permissions (new AWS service call) | [IAM policy update](#iam-policy-update) **then** [Lambda redeploy](#lambda-redeploy) |
| DynamoDB schema (new attribute / GSI) | [DynamoDB schema change](#dynamodb-schema-change) |
| Reseed data from live API | [Reseed DynamoDB](#reseed-dynamodb) |

Do not change `VITE_API_BASE` unless the API Gateway URL changed. It's baked into the JS bundle at build time.

---

## Frontend redeploy

```bash
cd galaxy-map

# .env already pins VITE_API_BASE to the API Gateway URL.
# Override here if needed, otherwise npm run build picks it up.
npm run build

aws s3 sync dist/ s3://$BUCKET/ --delete
```

Verify:

```bash
curl -s -o /dev/null -w "%{http_code}\n" "http://$BUCKET.s3-website-$REGION.amazonaws.com"
# → 200
```

Hard-refresh the frontend URL in the browser (the S3 website endpoint has no caching layer of its own, but browsers do — use Cmd-Shift-R).

---

## Lambda redeploy

For pure source-code edits to `index.mjs` (no new npm dependencies).

```bash
cd backend/lambda

zip -r function.zip index.mjs

aws lambda update-function-code \
  --function-name GalaxyMapAPI \
  --zip-file fileb://function.zip \
  --region $REGION
```

Verify:

```bash
curl -s "$API_URL/api/systems" | python3 -c "import sys,json; d=json.load(sys.stdin); print(f'{len(d)} systems')"
# → 6757 systems (or current count)
```

If the response looks wrong, tail CloudWatch logs:

```bash
aws logs tail /aws/lambda/GalaxyMapAPI --follow --region $REGION
```

---

## Lambda redeploy with deps

If `backend/lambda/package.json` gained / dropped a dependency, the deployment zip must include `node_modules/`.

```bash
cd backend/lambda

rm -rf node_modules function.zip
npm install --omit=dev

zip -r function.zip index.mjs node_modules package.json

aws lambda update-function-code \
  --function-name GalaxyMapAPI \
  --zip-file fileb://function.zip \
  --region $REGION
```

If the zip exceeds ~50 MB, upload via S3:

```bash
aws s3 cp function.zip s3://$BUCKET-lambda/function.zip
aws lambda update-function-code \
  --function-name GalaxyMapAPI \
  --s3-bucket $BUCKET-lambda --s3-key function.zip \
  --region $REGION
```

---

## API Gateway route sync

Only needed when `event.routeKey` cases in `index.mjs` are added, removed, or renamed. The Lambda handler by itself won't receive traffic for a route API Gateway doesn't know about.

```bash
export API_ID=awbivenbgc
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)

# List existing routes
aws apigatewayv2 get-routes --api-id $API_ID \
  --query 'Items[].[RouteId,RouteKey]' --output table

# Find the Lambda integration id (same one all routes share)
INTEGRATION_ID=$(aws apigatewayv2 get-integrations --api-id $API_ID \
  --query 'Items[0].IntegrationId' --output text)

# Add a new route
aws apigatewayv2 create-route \
  --api-id $API_ID \
  --route-key 'GET /api/new-endpoint' \
  --target "integrations/$INTEGRATION_ID"

# Delete a removed route
aws apigatewayv2 delete-route \
  --api-id $API_ID \
  --route-id <route-id-from-list>
```

HTTP APIs auto-deploy on the `$default` stage — changes are live within seconds. No stage redeploy needed.

---

## IAM policy update

Edit the inline policy on `GalaxyMapLambdaRole` when Lambda starts calling a new AWS service (e.g., S3, SQS) or touching a new table.

```bash
# Inspect current inline policy
aws iam get-role-policy \
  --role-name GalaxyMapLambdaRole \
  --policy-name DynamoDBAccess

# Replace it (put-role-policy overwrites)
cat > /tmp/lambda-policy.json << 'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:DeleteItem",
        "dynamodb:Scan",
        "dynamodb:Query",
        "dynamodb:BatchWriteItem"
      ],
      "Resource": [
        "arn:aws:dynamodb:us-east-1:*:table/GalaxyMapSystems",
        "arn:aws:dynamodb:us-east-1:*:table/GalaxyMapSystems/index/*"
      ]
    }
  ]
}
EOF

aws iam put-role-policy \
  --role-name GalaxyMapLambdaRole \
  --policy-name DynamoDBAccess \
  --policy-document file:///tmp/lambda-policy.json
```

Lambda picks up the new permissions on the next invocation — no function redeploy required just for a policy change.

---

## DynamoDB schema change

DynamoDB is schemaless for attributes — just write the new fields from `index.mjs` and redeploy Lambda. Schema changes are only required when you add a new index or change key types.

Adding a new GSI (non-blocking; backfills in the background):

```bash
aws dynamodb update-table \
  --table-name GalaxyMapSystems \
  --attribute-definitions AttributeName=newAttr,AttributeType=S \
  --global-secondary-index-updates \
    'Create={IndexName=NewAttrIndex,KeySchema=[{AttributeName=newAttr,KeyType=HASH}],Projection={ProjectionType=ALL}}'

# Wait until the new GSI is ACTIVE before querying it
aws dynamodb describe-table \
  --table-name GalaxyMapSystems \
  --query 'Table.GlobalSecondaryIndexes[].[IndexName,IndexStatus]' \
  --output table
```

If you change the data shape in a breaking way (renamed keys, different types), back up first:

```bash
aws dynamodb create-backup \
  --table-name GalaxyMapSystems \
  --backup-name "pre-schema-change-$(date +%Y%m%d)"
```

---

## Reseed DynamoDB

Wipes and reloads every item from the canonical source API. Only needed if the table has been corrupted or you want to resync from the source.

```bash
cd backend
SOURCE_URL="https://galaxy-map-52-206-81-107.nip.io/api/systems" \
TABLE_NAME=GalaxyMapSystems \
AWS_REGION=us-east-1 \
node scripts/seedDynamo.mjs
```

The script overwrites existing items by `id` via `BatchWriteItem`. It does not delete stale items — if you need a clean slate, delete + recreate the table first (see "Tearing Down" in `AWS-PROJECT-DEPLOYMENT.md`).

---

## Rollback

### Frontend

S3 has no built-in versioning on this bucket, so rollback = rebuild the previous git commit and re-sync:

```bash
cd galaxy-map
git stash           # save current work
git checkout <previous-commit>
npm run build
aws s3 sync dist/ s3://$BUCKET/ --delete
git checkout -      # return to previous branch
git stash pop
```

To make future rollbacks one-command, enable S3 versioning before the next deploy:

```bash
aws s3api put-bucket-versioning \
  --bucket $BUCKET \
  --versioning-configuration Status=Enabled
```

### Lambda

Lambda keeps the previous code until the next `update-function-code` call. To restore, redeploy the previous git commit the same way you'd do a forward deploy.

For a real rollback story, publish versions going forward:

```bash
# After each deploy
aws lambda publish-version --function-name GalaxyMapAPI

# List versions to pick a target
aws lambda list-versions-by-function --function-name GalaxyMapAPI \
  --query 'Versions[].[Version,LastModified]' --output table
```

---

## Post-deploy smoke test

```bash
# API (should print a system count and Coruscant's record)
curl -s "$API_URL/api/systems" | python3 -c "import sys,json; d=json.load(sys.stdin); print(f'{len(d)} systems')"
curl -s "$API_URL/api/systems/1161" | python3 -m json.tool
curl -s "$API_URL/api/systems/1161/nearby" | python3 -c "import sys,json; d=json.load(sys.stdin); print(f'{len(d)} nearby')"

# Frontend is reachable
curl -s -o /dev/null -w "%{http_code}\n" "http://$BUCKET.s3-website-$REGION.amazonaws.com"
```

Open the frontend URL in a browser and confirm:

1. Grid renders with the full system count (no "SIGNAL LOST" overlay).
2. Clicking a cell populates the right-hand system list.
3. Clicking a system navigates to `/systems/:id`.
4. Hard-refresh on `/systems/1161` still loads (SPA fallback via S3 error document).
5. DevTools Network tab: every `fetch` hits the API Gateway URL and returns 200 with CORS headers.

If anything fails, tail Lambda logs to see the actual error:

```bash
aws logs tail /aws/lambda/GalaxyMapAPI --follow --region $REGION
```

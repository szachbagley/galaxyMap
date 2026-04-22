# Custom Domain Setup — navicomputer.net

End-to-end walkthrough for putting `https://navicomputer.net` in front of the existing serverless infrastructure. The S3 website endpoint already works, but it's HTTP-only and on an AWS-owned hostname. To get HTTPS on a custom domain, we add CloudFront + ACM, and move DNS to Route 53 so the apex (`navicomputer.net` with no `www.`) can alias to CloudFront.

> **Why Route 53 and not GoDaddy DNS?**
> The naked apex domain (`navicomputer.net`) can't be a `CNAME` — DNS doesn't allow it. AWS hosted zones support ALIAS `A` records that point apex at CloudFront natively; GoDaddy's DNS does not. Moving the zone to Route 53 is the standard fix.

---

## End state

```
User ──https──▶ navicomputer.net  ─(Route 53 ALIAS)──▶ CloudFront ──http──▶ S3 website endpoint
                www.navicomputer.net ──(same)──────────▶ (same)
User ──https──▶ awbivenbgc.execute-api…/api/*  (unchanged; Lambda-backed, CORS already enabled)
```

| Resource | Value |
|---|---|
| Domain | `navicomputer.net` (purchased at GoDaddy) |
| Route 53 hosted zone | created in Step 1 |
| ACM certificate | `navicomputer.net` + `www.navicomputer.net` (must be in **us-east-1**) |
| CloudFront distribution | new, created in Step 3 |
| S3 origin | `galaxy-map-frontend-542.s3-website-us-east-1.amazonaws.com` (website endpoint — not the REST endpoint) |
| API | stays at `https://awbivenbgc.execute-api.us-east-1.amazonaws.com` |

Estimated marginal cost: Route 53 hosted zone $0.50/mo, CloudFront ~free at low traffic (1 TB/mo free tier first 12 months), ACM cert free. Total ≈ $0.50/mo.

---

## Prerequisites

```bash
aws sts get-caller-identity   # must succeed, account 403894226819
export DOMAIN=navicomputer.net
export REGION=us-east-1
export BUCKET=galaxy-map-frontend-542
export S3_ORIGIN="${BUCKET}.s3-website-${REGION}.amazonaws.com"
```

---

## Step 1 — Create a Route 53 hosted zone and move DNS authority to it

### 1a — Create the zone

```bash
aws route53 create-hosted-zone \
  --name $DOMAIN \
  --caller-reference "galaxymap-$(date +%s)"
```

Capture the zone ID:

```bash
export ZONE_ID=$(aws route53 list-hosted-zones-by-name \
  --dns-name $DOMAIN \
  --query 'HostedZones[0].Id' --output text | sed 's|/hostedzone/||')
echo $ZONE_ID
```

### 1b — Read the 4 AWS nameservers

```bash
aws route53 get-hosted-zone --id $ZONE_ID \
  --query 'DelegationSet.NameServers' --output text
# → 4 hostnames like ns-1234.awsdns-12.org, ns-5678.awsdns-34.co.uk, etc.
```

### 1c — Point GoDaddy at those nameservers (manual, in GoDaddy UI)

1. Log into GoDaddy → **My Products** → **Domains** → **navicomputer.net** → **DNS** → scroll to **Nameservers** → **Change**.
2. Select **Enter my own nameservers (advanced)**.
3. Paste the 4 AWS hostnames from Step 1b (no trailing dot). Save.
4. GoDaddy will warn about propagation — accept.

Propagation typically completes in 10–60 minutes; don't proceed until it has. Verify:

```bash
dig +short NS $DOMAIN @8.8.8.8
# → should list the 4 awsdns names, not GoDaddy's
```

---

## Step 2 — Request an ACM certificate (us-east-1)

CloudFront only trusts certificates from the `us-east-1` region, regardless of where your other resources live.

### 2a — Request the certificate

```bash
CERT_ARN=$(aws acm request-certificate \
  --domain-name $DOMAIN \
  --subject-alternative-names "www.$DOMAIN" \
  --validation-method DNS \
  --region us-east-1 \
  --query CertificateArn --output text)
echo $CERT_ARN
```

### 2b — Read the validation CNAME records ACM wants

```bash
aws acm describe-certificate \
  --certificate-arn $CERT_ARN \
  --region us-east-1 \
  --query 'Certificate.DomainValidationOptions[].[DomainName,ResourceRecord.Name,ResourceRecord.Value]' \
  --output table
```

ACM returns one CNAME per name (apex + www). For example:

```
_abc123.navicomputer.net.        CNAME  _xyz.acm-validations.aws.
_def456.www.navicomputer.net.    CNAME  _uvw.acm-validations.aws.
```

### 2c — Create those CNAMEs in Route 53

Easiest path is the console: **ACM → certificate → "Create records in Route 53"** button (one click, creates both CNAMEs).

CLI equivalent, run per record:

```bash
cat > /tmp/acm-validate.json << EOF
{
  "Changes": [{
    "Action": "UPSERT",
    "ResourceRecordSet": {
      "Name": "<record name from 2b>",
      "Type": "CNAME",
      "TTL": 300,
      "ResourceRecords": [{"Value": "<record value from 2b>"}]
    }
  }]
}
EOF

aws route53 change-resource-record-sets \
  --hosted-zone-id $ZONE_ID \
  --change-batch file:///tmp/acm-validate.json
```

### 2d — Wait for issuance

```bash
aws acm wait certificate-validated \
  --certificate-arn $CERT_ARN \
  --region us-east-1
echo "Cert issued."
```

Usually takes 2–5 minutes once GoDaddy's NS change has propagated to Route 53.

---

## Step 3 — Create the CloudFront distribution

The fastest path is the AWS Console; the config blob is large and tedious over CLI. Console steps:

1. **CloudFront → Create distribution.**
2. **Origin domain:** paste `galaxy-map-frontend-542.s3-website-us-east-1.amazonaws.com` exactly (the **website** hostname — AWS will NOT auto-suggest it; type it in). Do not pick the REST bucket suggestion.
3. **Protocol:** HTTP only (S3 website endpoints don't speak HTTPS).
4. **Viewer protocol policy:** Redirect HTTP to HTTPS.
5. **Allowed HTTP methods:** GET, HEAD.
6. **Cache policy:** CachingOptimized (managed).
7. **Alternate domain names (CNAMEs):** add `navicomputer.net` and `www.navicomputer.net`.
8. **Custom SSL certificate:** pick the ACM cert from Step 2.
9. **Default root object:** `index.html`.
10. **Price class:** "Use only North America and Europe" (cheapest; fine for class project).
11. **Web Application Firewall:** Do not enable (extra cost, not needed).
12. Create.

**SPA deep links:** the S3 website endpoint already serves `index.html` on 404, so React Router deep links (e.g. `/systems/1161`) work through CloudFront with no custom error responses needed. If you ever switch the origin to the S3 REST endpoint, you'd need to add a custom error response (403→200 → `/index.html`).

Wait for the distribution to reach **Deployed** status (5–15 min):

```bash
export DIST_ID=<the new distribution id from the console>

aws cloudfront wait distribution-deployed --id $DIST_ID
echo "CloudFront ready."

# Note the CloudFront domain for the next step
aws cloudfront get-distribution --id $DIST_ID \
  --query 'Distribution.DomainName' --output text
# → d1234abcd.cloudfront.net
```

---

## Step 4 — Point Route 53 at CloudFront

Create ALIAS A records for the apex and `www`. CloudFront's hosted zone ID is the fixed value `Z2FDTNDATAQYW2`.

```bash
export CF_DOMAIN=$(aws cloudfront get-distribution --id $DIST_ID \
  --query 'Distribution.DomainName' --output text)

cat > /tmp/route53-alias.json << EOF
{
  "Changes": [
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "$DOMAIN",
        "Type": "A",
        "AliasTarget": {
          "HostedZoneId": "Z2FDTNDATAQYW2",
          "DNSName": "$CF_DOMAIN",
          "EvaluateTargetHealth": false
        }
      }
    },
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "www.$DOMAIN",
        "Type": "A",
        "AliasTarget": {
          "HostedZoneId": "Z2FDTNDATAQYW2",
          "DNSName": "$CF_DOMAIN",
          "EvaluateTargetHealth": false
        }
      }
    }
  ]
}
EOF

aws route53 change-resource-record-sets \
  --hosted-zone-id $ZONE_ID \
  --change-batch file:///tmp/route53-alias.json
```

DNS propagation inside Route 53 is near-instant, but browser / resolver caches may take a few minutes.

---

## Step 5 — Verify

```bash
# DNS resolves to CloudFront
dig +short A $DOMAIN
dig +short A www.$DOMAIN

# HTTPS works, serves index.html
curl -sI https://$DOMAIN/ | head -3
# → HTTP/2 200

# HTTP redirects to HTTPS
curl -sI http://$DOMAIN/ | head -3
# → HTTP/1.1 301 with Location: https://...

# API still reachable from the browser origin (CORS already allows *)
curl -s "https://awbivenbgc.execute-api.us-east-1.amazonaws.com/api/systems" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print(f'{len(d)} systems')"
```

Open `https://navicomputer.net` in a browser:

1. Grid renders with the full system catalog.
2. DevTools → Network: the HTML + JS + CSS come from CloudFront; the `/api/*` XHRs hit `awbivenbgc.execute-api...` with CORS 200s.
3. Search panel + system list panel both work.
4. Clicking a system navigates to `/systems/:id`; hard-refreshing the deep link also works (SPA fallback).
5. No certificate warnings in the address bar — the lock icon is closed.

---

## Step 6 — Update frontend redeploy flow to invalidate CloudFront

CloudFront caches static assets aggressively. The Vite build hashes JS/CSS filenames so they bust automatically, but `index.html` does not — it has the same name every build. After any `aws s3 sync`, invalidate `/index.html` so visitors see the new bundle reference immediately:

```bash
# After the existing `aws s3 sync dist/ s3://$BUCKET/ --delete`
aws cloudfront create-invalidation \
  --distribution-id $DIST_ID \
  --paths "/index.html" "/"
```

Add that line to `SERVERLESS-UPDATE-DEPLOYMENT.md` under "Frontend redeploy" once the distribution exists. Keep the distribution ID in an env var or the doc so it's a one-liner.

---

## Optional Step 7 — Same-origin API via a CloudFront `/api/*` behavior

**Skip unless you want to drop the API Gateway hostname from the browser bundle.** Benefits: cleaner devtools (everything on `navicomputer.net`), no CORS surface area, API Gateway URL not leaked. Cost: a small CloudFront behavior change + frontend rebuild.

1. In the distribution, **Behaviors → Create behavior**:
   - Path pattern: `/api/*`
   - Origin: **Create origin** → `awbivenbgc.execute-api.us-east-1.amazonaws.com`, protocol HTTPS only, origin path empty.
   - Viewer protocol policy: Redirect HTTP to HTTPS.
   - Allowed methods: GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE.
   - Cache policy: CachingDisabled (managed).
   - Origin request policy: AllViewerExceptHostHeader (managed).
2. Update the frontend to use a relative `/api` base:
   ```bash
   # galaxy-map/.env
   VITE_API_BASE=/api
   ```
3. Rebuild + redeploy:
   ```bash
   cd galaxy-map
   npm run build
   aws s3 sync dist/ s3://$BUCKET/ --delete
   aws cloudfront create-invalidation --distribution-id $DIST_ID --paths "/index.html" "/"
   ```
4. Verify `curl https://$DOMAIN/api/systems` returns the same JSON as before.

After this, CORS is irrelevant (same origin), so the `CORS` object in `backend/lambda/index.mjs` becomes dead weight but is safe to leave.

---

## Rollback

If something is wrong and you want to revert to the S3 website URL while debugging:

```bash
# Disable the distribution (takes ~10 min to propagate, but DNS change is instant)
# Easiest: in Route 53, delete the two A ALIAS records created in Step 4.
# Users hitting navicomputer.net will get NXDOMAIN; the S3 website URL still works.
```

Or temporarily forward apex to the S3 website URL via a TXT/redirect pattern (not recommended — better to fix forward).

---

## Deployed Reference

_Fill in after completing the steps:_

| Resource | Value |
|---|---|
| Route 53 zone ID | `Z078041138S0SH8OT7JFX` |
| ACM certificate ARN (us-east-1) | `arn:aws:acm:us-east-1:403894226819:certificate/1914cc5c-eb73-481f-80b2-40e9eda9aafd` |
| CloudFront distribution ID | `ENX3QG724VX33` |
| CloudFront domain | `dmrejo7h6xu58.cloudfront.net` |
| Custom domain | `https://navicomputer.net` |
| Custom domain (www) | `https://www.navicomputer.net` |

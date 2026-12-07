# Registry for Groups browser regression

The GitHub Actions **End-user QA** workflow uses a fresh service PostgreSQL
database, a disposable loopback-only Next.js copy and a local mail capture. It
loads the actual migrations and audit trigger. The browser cannot reach external
origins; the app process receives only fixture values, no real provider keys or
environment files. The copy uses local font stand-ins and points Resend's HTTP
request at the local capture; production source and provider settings are unchanged.

| ID | Journey |
| --- | --- |
| RG-ACCOUNT-001 | Sign up, reject login before verification, follow captured link, and sign in from a fresh browser with password validation. |
| RG-INVITE-001 | Reject a different address and an unverified intended address; then confirm the verified recipient can still redeem the same invitation. |
| RG-GROUP-001 | Create a group and wishlist; verify that a single-use invite cannot be reused and that explicitly shareable links remain unbound; confirm the same generic whole-list warning, private purchased-only notices, and buyer-only history even after a delivery failure. |
| RG-GIFT-001 | Open a wishlist and add gifts; reserve, buy and remove items; compare cancelled warnings; ensure only the buyer receives the removal notice, including when the mock provider rejects delivery; verify private Giving history and actual audit transitions. |

The gift case seeds initial memberships and an empty wishlist after browser
signup; the group case covers new group creation and invites separately. The suite does not verify
production email delivery, real accounts, Turnstile, retailer orders, or the
real-device experience. No app or production database is deployed by this workflow.

## Local run

From a clean checkout on Linux (Node 24, Docker, and free ports 4317, 4318, and 55432):

```sh
docker run --rm -d --name registry-qa-postgres -p 127.0.0.1:55432:5432 \
  -e POSTGRES_DB=registry_qa -e POSTGRES_USER=registry_qa \
  -e POSTGRES_PASSWORD=fixture_only postgres:17
npm ci
npm install --no-save --package-lock=false @playwright/test@1.65.2
npx playwright install chromium
node qa/run.mjs
docker stop registry-qa-postgres
```

Use a fresh disposable service for each run. The runner refuses databases with
existing application tables. The workflow runs on pull requests and main;
detailed artifacts (JSON, failing screenshots and traces) expire after 30 days.
Compact main-only summaries persist under `qa-history/results/`. A draft run
does not enter the durable main archive. Use unique `RG-AREA-000` case IDs.

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Private gift history

Production deployment installs `drizzle/ops/gift_history.sql`. It records an
initial snapshot of surviving claims, then appends reservations, purchases,
status changes, cancellations, and claim loss due to item or list deletion.
An existing snapshot is not a reconstruction of its earlier history.
Cancelling a registry claim is not evidence of a cancelled retailer order.

Only database operators can read `registry_audit.gift_history`; do not expose
it in the site or Data API. Account IDs can be joined to the active user table
for names. The history does not store emails, display names, or product URLs.
If an account is deleted, its old identifier remains but its name cannot be
looked up. Existing user-facing behavior and surprise protections are unchanged.

To test with a disposable embedded PostgreSQL instance:
`npm install --no-save --package-lock=false @electric-sql/pglite`, then
`node scripts/test-gift-history.mjs`.

A wishlist removal always prompts the owner with the same no-spoilers warning.
After a single item is deleted, the site emails verified buyer accounts that
had marked it purchased. It never sends a notice to the wishlist owner, buyers
who only reserved the item, or unrelated accounts. The buyer's private Giving
page keeps a record even if email delivery fails. Neither action changes a
retailer order. To test the targeting queries with the same disposable database:
`node scripts/test-gift-removal.mjs`.

## Recurring gift list cleanup

Wishlist gifts with every requested quantity marked purchased automatically
leave active wishlists on Christmas Day or the day after the owner's birthday
(Eastern time). Add an optional month/day under Account settings. Unpurchased,
reserved, partially purchased, general and pick-list items remain. The job
catches up on the first relevant list or Giving-page access after the date;
purchases for next year's occasion are not cleared early. Purchasers keep their
private Giving record, and cleanup itself sends no gift-removal email. February
29 birthdays use February 28 in non-leap years. Run
`node scripts/test-occasion-cleanup.mjs` with the disposable PGlite database.

## Lifecycle emails

A daily Vercel Cron job (`vercel.json`, 9 AM Eastern) calls
`/api/cron/lifecycle-emails`, which sends:

- **Welcome nudge:** 3 to 10 days after signup, if the person has no wishlist or no birthday yet.
- **Birthday reminder:** 14 to 21 days before the person's own birthday. It goes only to them, so birthdays stay private.
- **Christmas reminder:** November 1 to 15.
- **Thank-you:** December 27 to January 10, to people who had an account by Christmas, with an add-your-birthday prompt.

Only verified accounts that haven't unsubscribed get them. `email_log` records
one send per person, per email, per year, and the claim is made before sending,
so reruns and overlapping runs never double-send. Each window is a range, so a
missed run catches up the next day. A run sends at most 150 emails; the rest go
the next day.

Every email has an unsubscribe link (`/unsubscribe`, one click in mail apps via
`List-Unsubscribe`) and the postal address from `EMAIL_POSTAL_ADDRESS`.
Unsubscribing stops only these emails, not account emails.

Nothing sends until `LIFECYCLE_EMAILS_ENABLED=true`, `CRON_SECRET` and
`EMAIL_POSTAL_ADDRESS` are set in Vercel. Before turning it on, check who would
get what today, and send yourself every template:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" "https://registryforgroups.com/api/cron/lifecycle-emails?dryRun=1"
curl -H "Authorization: Bearer $CRON_SECRET" "https://registryforgroups.com/api/cron/lifecycle-emails?samples=1"
```

The tables come from `drizzle/0008_lifecycle_emails.sql`, applied by the
production build like 0007.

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

## Ingest API

`POST /api/ingest/transactions` upserts categorized transactions for one Firebase user. `GET /api/ingest/transactions?month=YYYY-MM` returns each row (id, date, amount, category, spending, description, merchant, account, needsReview, oneOff, categorySource) plus spending totals. `GET /api/ingest/summary?from=YYYY-MM&to=YYYY-MM` returns `byMonth.byCategory`, a merchant rollup, and typical-vs-total spending. Typical spending omits rows with `oneOff: true`. An open month is cut off at today in America/Detroit; `today=YYYY-MM-DD` overrides that date. `GET /api/ingest/config` returns category names, issuer mappings, and import rules.

`oneOff` is an explicit per-transaction flag. Ingest never infers it from the amount. Setting it in the app marks the row `userEdited`, so a later post leaves the flag in place.

Set these in Vercel (Preview and Production). Leave them empty in `.env.example`; do not commit real values.

- `INGEST_TOKEN` — long random bearer token
- `INGEST_UID` — Firebase Auth uid the routes read and write

Both routes return 503 until those are set. They use the existing `FIREBASE_SERVICE_ACCOUNT_JSON` admin credential. Loose adoption of older CSV rows runs only when the post includes `cutoverBefore` (`YYYY-MM-DD`).

Category precedence on a post is: a category Sean already edited, then a matching import rule (`GET /api/ingest/config` lists them), then the category name in the payload, then Uncategorized with `needsReview`. `forceCategory: true` on a row lets the payload name beat a rule. The response includes `categorySources` counts (`user`, `rule`, `bot`, `none`).

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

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

`POST /api/ingest/transactions` upserts categorized transactions for one Firebase user. `GET /api/ingest/transactions?month=YYYY-MM` returns each row (id, date, amount, category, spending, description, merchant, account, needsReview, oneOff, categorySource, notes, pending, userEdited, reimbursable, exclusionReason, countsTowardSpending) plus spending totals. Rows are ordered by date, then id. The same list accepts `from` and `to` as inclusive `YYYY-MM-DD` instead of `month`, and optional `category` (name or id), `needsReview=true|false`, and `q` (case-insensitive match on description, merchant, notes, and account). A month or a date range is required. A month GET is capped at 500 rows and sets `truncated: true` when that cap is hit; totals still include every match. A date-range response is capped the same way, includes `from` and `to`, and omits `month`. Month responses also include `from` and `to`. An unknown `category` is 400, not an empty list.

`GET /api/ingest/summary?from=YYYY-MM&to=YYYY-MM` returns `byMonth.byCategory`, a merchant rollup, and typical-vs-total spending. Typical spending omits rows with `oneOff: true`. An open month is cut off at today in America/Detroit; `today=YYYY-MM-DD` overrides that date. `GET /api/ingest/config` returns category names, issuer mappings, and import rules.

Writes, all with the same bearer token and `dryRun: true` (JSON body, or `?dryRun=true` on DELETE) so nothing is stored:

- `POST /api/ingest/categories` — `{ name, color?, countsTowardSpending? }`. Name is unique. Color, when set, must be `#rrggbb` (case-insensitive); otherwise 400. Defaults are color `#0ea5e9`, `countsTowardSpending: true`, `sortOrder` one past the current max.
- `PATCH /api/ingest/categories/:id` — name, color, or `countsTowardSpending`. Color must be `#rrggbb`. Cannot rename Uncategorized or change its `countsTowardSpending`. Changing the spending flag on any other category does not rewrite existing transactions.
- `POST /api/ingest/rules` and `PATCH /api/ingest/rules/:id` — import rules (`set_category`, `exclude_spending`, `set_category_and_exclude`). `categoryId` must exist. A `regex` pattern must compile. `pattern` is at most 200 characters.
- `DELETE /api/ingest/rules/:id` — hard delete.
- `PATCH /api/ingest/transactions/:id` — id is the Firestore doc id or `externalId`. Body may set `category` (name or id; unknown names are rejected), `notes`, `needsReview`, `reimbursable`, `exclusionReason`, `oneOff`, and `force`.
- `DELETE /api/ingest/transactions/:id` — hard delete. `force` may be in the body or `?force=true`.

A successful transaction update sets `userEdited` and `updatedAt`, including a notes-only edit. `categorySource` becomes `"user"` only when the category or an exclusion changes (`exclusionReason`, `reimbursable`, or `countsTowardSpending` taken from the new category). Changing category keeps an explicit exclusion — `exclusionReason` of `user_excluded` or `card_payment`, and `reimbursable`, including `exclusionReason: "reimbursable"` — unless the body sets that field. If the row is already `userEdited` and `force` is not true, the write is skipped with HTTP 409 and `skippedUserEdited: true`. The read, that check, and the write run in one Firestore transaction, so an in-app edit that lands in between is not overwritten. `force` does not change monthly ingest: `forceCategory: true` on a post still beats an import rule only, and still does not overwrite a `userEdited` row.

`oneOff` is an explicit per-transaction flag. Ingest never infers it from the amount. Setting it in the app marks the row `userEdited`, so a later post leaves the flag in place.

`POST /api/mcp` is a streamable-HTTP MCP server (no SSE) with the same bearer token. Tools: `get_config`, `list_transactions`, `get_summary`, `search_transactions`, `create_category`, `update_category`, `create_rule`, `update_rule`, `delete_rule`, `update_transaction`, `delete_transaction`. Payloads match the REST routes, including `dryRun` and `force`. There is no OAuth metadata endpoint. A 401 sends `WWW-Authenticate: Bearer` with no `resource_metadata` parameter. A missing token says `No authorization provided`; a token that does not match says `Invalid token`. The token is not included in the response.

Set these in Vercel (Preview and Production). Leave them empty in `.env.example`; do not commit real values.

- `INGEST_TOKEN` — long random bearer token, shared by `/api/ingest/*` and `/api/mcp`
- `INGEST_UID` — Firebase Auth uid the routes read and write

The routes return 503 until those are set. They use the existing `FIREBASE_SERVICE_ACCOUNT_JSON` admin credential. Loose adoption of older CSV rows runs only when the post includes `cutoverBefore` (`YYYY-MM-DD`). Real writes also merge a short stub onto `users/{uid}/integrations/api_writes` (`updatedAt`, `kind`, `id`, `dryRun`, `source`). `dryRun` does not write that stub.

Category precedence on a post is: a category Sean already edited, then a matching import rule (`GET /api/ingest/config` lists them), then the category name in the payload, then Uncategorized with `needsReview`. `forceCategory: true` on a row lets the payload name beat a rule. The response includes `categorySources` counts (`user`, `rule`, `bot`, `none`).

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

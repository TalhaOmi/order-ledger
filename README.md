# Order Ledger

A small order and repayment ledger with a reconciliation check against a bank statement.
Node + TypeScript API, SQLite persistence, CSV bank import, and a React page. 74 tests.

![status](https://img.shields.io/badge/tests-74%20passing-brightgreen) ![node](https://img.shields.io/badge/node-%3E%3D22.13-blue)

## What it does

- Record **orders** and **repayments**. Each order shows paid, outstanding and a status (unpaid, partial, paid).
- **Rejects bad data**: duplicates, unknown orders, overpayment, fractional cents, impossible dates.
- Import a **bank statement CSV** and **reconcile** it against the ledger, with a tolerance in days.
- Data is stored in **SQLite**, so it survives restarts.

## Run it

Needs Node 22.13 or newer (SQLite comes from Node itself, so there is nothing native to build).

```bash
npm install
npm run dev        # API on :3001 and the React page on http://localhost:5173
```

Or as one process: `npm start` builds the page and serves it from the API at http://localhost:3001.

The first run loads demo data. Set `SEED_DEMO=0` to start empty. Other settings: `PORT` (3001), `DB_PATH` (`data/ledger.db`).
Try `samples/bank-statement.csv` with the upload button to reproduce the demo reconciliation.

```bash
npm test           # Jest: node tests plus React tests in jsdom
npm run typecheck
npm run check      # typecheck + tests + web build (what CI runs)
```

## How reconciliation works

`reconcile(ledger, bankLines, { toleranceDays })` in `src/reconcile.ts` runs three steps.

1. **Reference pass.** A ledger repayment id equal to a bank reference is paired with that line. If its amount or order differs it is reported as a mismatch. It is not quietly re-matched to something else.
2. **Amount and date pass.** Leftover repayments are paired with leftover bank credits that have the same amount (and the same order, if the bank line names one) within the tolerance. Pairs are accepted closest date first and one-to-one, so the output is deterministic. These are listed as "please confirm" and do not fail the check.
3. **Invariant.** `sum(orders) - sum(repayments) = sum(per-order outstanding)` must hold.

Anything left is an exception: missing in bank, missing in ledger, amount mismatch, order mismatch, or a reference repeated in the statement.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/orders` | Orders with paid, outstanding and status |
| POST | `/api/orders` | `{customer, amountCents, id?, createdAt?}`, id and date default |
| GET | `/api/repayments` | All repayments |
| POST | `/api/repayments` | `{orderId, amountCents, id?, paidAt?}` |
| GET | `/api/bank-statement` | The imported statement |
| PUT | `/api/bank-statement` | Raw `text/csv` body, replaces the statement atomically |
| GET | `/api/reconcile?toleranceDays=3` | Reconciliation report |
| GET | `/api/health` | Liveness |

Errors are JSON: `400` validation (with a `details` list, one entry per problem, row numbers for CSV), `404` unknown order, `409` duplicate id or overpayment, `413` body too large.

CSV columns (header names are flexible): a date as `YYYY-MM-DD` and an amount are required; reference and order are optional. Credits only.

## Design notes

- **Integer cents everywhere.** Amounts typed in the UI are parsed from strings, never through floats (`19.99` is exactly 1999).
- **Rules live in `Ledger`, storage behind a `Store` interface** (`MemoryStore` for tests, `SqliteStore` in production). A write goes to the store first and memory second, so a failed write cannot leave the two out of step.
- **The database enforces the basics too**: foreign keys and `amount > 0` checks, so a bug in the app layer cannot store a payment for a missing order.
- **Validation at the edge** with zod (`src/schemas.ts`); unknown fields are rejected.

```
web/ (React) ──fetch──> src/app.ts (Express + zod)
                              │
                 src/ledger.ts (rules) ── src/reconcile.ts (pure function)
                              │
                 src/store.ts (Memory | SQLite)    src/csv.ts (statement parser)
```

## Known limits

- **One-to-one matching only.** A single bank deposit that pays several repayments, or the reverse, is not matched.
- **No reversals, edits or refunds.** Repayments are append-only. Overpayments are rejected rather than held as credit.
- **No interest, fees or due dates**, and one currency (CAD) in the UI.
- **No auth**; it assumes a single trusted user.
- **One bank statement at a time.** Importing replaces the previous one.
- **Exceptions are shown but cannot be resolved** (accepted or written off) in the app.
- SQLite uses `node:sqlite`, which Node still labels experimental, so a warning prints on start.
- The React page is covered by jsdom tests and a production build, but I have not clicked through it in a real browser.

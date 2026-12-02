# Order Ledger

A small order and repayment ledger with a reconciliation check against a bank statement.
Node + TypeScript API, SQLite persistence, CSV bank import, and a React page. 98 tests.

![status](https://img.shields.io/badge/tests-98%20passing-brightgreen) ![node](https://img.shields.io/badge/node-%3E%3D22.13-blue)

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

On Windows PowerShell, if `npm` is blocked with "running scripts is disabled", run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once (or use `npm.cmd`).

Or as one process: `npm start` builds the page and serves it from the API at http://localhost:3001.

The first run loads demo data. Set `SEED_DEMO=0` to start empty. Other settings: `PORT` (3001), `DB_PATH` (`data/ledger.db`).
Try `samples/bank-statement.csv` with the upload button to reproduce the demo reconciliation.

```bash
npm test           # Jest: node tests plus React tests in jsdom
npm run typecheck
npm run check      # typecheck + tests + web build (what CI runs)
```

## Demo

The demo data is built to show every kind of reconciliation problem.

1. `npm run dev`, then open http://localhost:5173. The banner is red: PAY-2003 is $600.00 in the ledger but $580.00 at the bank, PAY-2005 never reached the bank, and TXN-778 is a bank credit with no ledger entry.
2. Under "Matched", PAY-2004 was paired on amount and date because the bank line has no reference. Set the date tolerance to 0 and it becomes an exception.
3. Try a repayment larger than the outstanding balance to see the validation error.
4. For the MCP server, create two users (`npm run mcp:user -- add alice --demo` and `npm run mcp:user -- add bob`), start `npm run mcp:http`, and connect a client with each token. Alice sees the demo orders, Bob sees nothing, and Bob asking for `ORD-1001` gets "Unknown order".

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

## MCP server (per-user tokens)

An [MCP](https://modelcontextprotocol.io) server over the same ledger, built with the official TypeScript SDK, so an AI client can list orders, inspect one, run the reconciliation and (optionally) record data. Each user has a token and sees only their own data.

```bash
# 1. create users (the token is printed once; only its hash is stored)
npm run mcp:user -- add alice --name "Alice" --demo     # --demo loads the sample data
npm run mcp:user -- add bob --read-only                 # read-only: write tools are not even listed
npm run mcp:user -- list
npm run mcp:user -- revoke bob                          # takes effect immediately, data is kept

# 2. start the server
npm run mcp:http        # http://127.0.0.1:3002/mcp  (MCP_PORT, HOST, MCP_DATA_DIR to change)
```

| Tool | Access | What it does |
| --- | --- | --- |
| `list_orders` | read | Orders with paid, outstanding and status. Filter by `status` or `customer`, page with `limit` and `offset` |
| `get_order` | read | One order plus all its repayments |
| `run_reconciliation` | read | Compare repayments to the user's bank statement (`toleranceDays`) |
| `add_order` | write | Create an order |
| `add_repayment` | write | Record a repayment, rejected on overpayment |
| `import_bank_statement` | write | Replace the statement from CSV text |

Connect a client:

```bash
# Claude Code (HTTP)
claude mcp add --transport http order-ledger http://127.0.0.1:3002/mcp --header "Authorization: Bearer <token>"
```

For clients that launch a local process (stdio), run `src/mcp/server-stdio.ts` with `LEDGER_TOKEN=<token>` and `MCP_DATA_DIR` set to an absolute path in the client's config. For example, command `npx`, args `["tsx", "<abs path>/src/mcp/server-stdio.ts"]`. On Windows the command may need to be `npx.cmd`.

**How isolation works**
- Every request must carry `Authorization: Bearer <token>`. Missing or unknown tokens get `401`.
- The token maps to one user, and **each user has their own SQLite file** (`data/mcp/users/<id>.db`). The tools take no user id, so there is nothing to tamper with and no query that could reach another user's rows. User ids are restricted to `[a-z0-9_-]` and the resolved path is checked to stay inside the data directory.
- The HTTP endpoint is stateless: a fresh server and transport are created for each request and bound to the authenticated user, so there are no sessions to hijack.
- Tokens are 256-bit random values. Only a SHA-256 hash is stored, comparison is constant-time, and `users.json` is written with mode 600. Revoking is picked up without a restart.
- The audit log records the user and tool name only, never arguments or tokens.
- The server binds to `127.0.0.1` and checks the `Host` header against DNS rebinding. Business-rule failures (overpayment, unknown order, bad CSV rows) come back as readable tool errors the model can act on.

**MCP limits**: a token grants everything its user can do (only a read-only flag exists, no finer scopes); no rate limiting, token expiry or rotation (revoke and re-issue); plain HTTP, so put TLS in front before exposing it beyond localhost (and set `HOST` and `MCP_ALLOWED_HOSTS`); run one server process per data directory. The MCP tests are transpile-only under Jest (the SDK's types exhaust ts-jest's type checker); `npm run typecheck` still checks them.

## Known limits

- **One-to-one matching only.** A single bank deposit that pays several repayments, or the reverse, is not matched.
- **No reversals, edits or refunds.** Repayments are append-only. Overpayments are rejected rather than held as credit.
- **No interest, fees or due dates**, and one currency (CAD) in the UI.
- **No auth**; it assumes a single trusted user.
- **One bank statement at a time.** Importing replaces the previous one.
- **Exceptions are shown but cannot be resolved** (accepted or written off) in the app.
- SQLite uses `node:sqlite`, which Node still labels experimental, so a warning prints on start.

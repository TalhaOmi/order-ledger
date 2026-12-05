# Order Ledger

A small order and repayment ledger with a reconciliation check against a bank statement.
Node + TypeScript API, SQLite persistence, CSV bank import, and a React page. 223 tests.

![status](https://img.shields.io/badge/tests-223%20passing-brightgreen) ![node](https://img.shields.io/badge/node-%3E%3D22.13-blue)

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
npm run check      # typecheck + tests + web build + secret scan (what CI runs)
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
| POST | `/api/repayments` | `{orderId, amountCents, id?, paidAt?}`; send an `Idempotency-Key` header to make retries safe (see below) |
| GET | `/api/bank-statement` | The imported statement |
| PUT | `/api/bank-statement` | Raw `text/csv` body, replaces the statement atomically |
| GET | `/api/reconcile?toleranceDays=3` | Reconciliation report |
| GET | `/api/health` | Liveness |

Errors are JSON: `400` validation (with a `details` list, one entry per problem, row numbers for CSV), `404` unknown order, `409` duplicate id or overpayment, `413` body too large, `422` idempotency key reused for a different request.

**Safe retries.** If a client times out on `POST /api/repayments` it cannot tell whether the payment was recorded. Send `Idempotency-Key: <unique string>` (a UUID works) and retry freely: a repeat with the same key and details records nothing new and returns the original response with `Idempotent-Replayed: true`. The same key with different details is a `422`. Failed requests are not remembered, so you can fix the request and reuse the key. Keys are kept for 24 hours. A different key means a different payment, even with identical details.

CSV columns (header names are flexible): a date as `YYYY-MM-DD` and an amount are required; reference and order are optional. Credits only.

## Design notes

- **Integer cents everywhere.** Amounts typed in the UI are parsed from strings, never through floats (`19.99` is exactly 1999).
- **Rules live in `Ledger`, storage behind a `Store` interface** (`MemoryStore` for tests, `SqliteStore` in production). A write goes to the store first and memory second, so a failed write cannot leave the two out of step.
- **The database enforces the basics too**: foreign keys and `amount > 0` checks, so a bug in the app layer cannot store a payment for a missing order.
- **Validation at the edge** with zod (`src/schemas.ts`); unknown fields are rejected.
- **Retries are safe**: the payment and its idempotency key are saved in one transaction (`src/idempotency.ts`).
- More reasoning in [docs/decisions.md](docs/decisions.md); threat notes in [SECURITY.md](SECURITY.md).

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
| `add_repayment` | write | Record a repayment, rejected on overpayment. Optional `idempotencyKey` makes retries safe |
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

**MCP limits**: a token grants everything its user can do (only a read-only flag exists, no finer scopes); a per-user in-memory rate limit but no token expiry or rotation (revoke and re-issue); plain HTTP, so put TLS in front before exposing it beyond localhost (and set `HOST` and `MCP_ALLOWED_HOSTS`); run one server process per data directory. The MCP tests are transpile-only under Jest (the SDK's types exhaust ts-jest's type checker); `npm run typecheck` still checks them.

## Working on this repo with Claude Code

The project carries its own Claude Code setup, so a new session starts with the right context and guard rails.

- **`CLAUDE.md`**: goal, stack, rules (integer cents, no user ids in MCP tools, never touch tokens), commands and gotchas.
- **Commands**: `/verify` runs `npm run check`; `/review-diff` reviews the current diff for money, error codes, auth and isolation; `/add-edge-case-test <rule>` writes rounding, duplicate, retry, overpayment and bad-date tests; `/add-mcp-tool <name> <what it does>` adds a tool with the isolation rules built in.
- **Hook** (`.claude/hooks/protect-secrets.mjs`): blocks edits to the token registry, `data/`, `.env` and database files, and tells Claude to use `npm run mcp:user` or `npm run demo:reset -- --yes` instead. Covered by tests.
- **Typecheck hook** (`.claude/hooks/typecheck-after-edit.mjs`): after an edit to a `.ts`/`.tsx` file it runs `tsc` and feeds errors straight back.
- **Permissions** (`.claude/settings.json`): safe commands pre-approved; reading or editing `.env`, `users.json` and `data/` and force-pushing are denied.
- **Secret scan**: `npm run check:secrets` (part of `npm run check` and CI). Run `npm run hooks:install` once per clone to also run it before every commit.
- **Demo reset**: stop the servers, then `npm run demo:reset -- --yes` wipes the demo data and prints fresh tokens for `alice` (with data) and `bob` (empty).
- **Parallel work**: [docs/worktrees.md](docs/worktrees.md) explains Git worktrees, with a 10-minute practice exercise.

## Built with Claude Code

This repo was built with Claude Code, directed by me through a written spec, rules in `CLAUDE.md`, and tests that had to pass before any change counted as done.

- **Spec first.** Money is integer cents; a bank line that quotes a repayment id belongs to that repayment; amount-and-date matches are suggestions, never silent; each MCP user gets their own database; a retried payment must not be recorded twice.
- **Rejected on purpose.** Floats for money (0.29 * 100 is 28.999999999999996). One shared database with a `user_id` column (one missed `WHERE` leaks data; separate files cannot). Plain-text tokens (SHA-256 hashes instead). Auto-accepting fuzzy bank matches (they hide real discrepancies). MCP sessions (stateless has no session id to steal). Answering an idempotent retry with a 409 (the client needs the first result).
- **Guard rails on the agent itself:** `CLAUDE.md` rules, a hook that blocks edits to tokens, `data/` and `.env`, deny rules for reading them, a typecheck after every TypeScript edit, and `/review-diff` before committing anything that touches money, auth or isolation (see below).
- **A bug the tests missed.** The stdio MCP test launched the `tsx` binary from `node_modules/.bin`. It passed on Linux and failed on Windows, where that file is a `.cmd` shim. Only running the suite on the real machine exposed it. Lesson: a green run on one OS does not prove another.
- **A bug the tests caught.** The amount parser accepted `12,3456,.5` because it stripped commas anywhere. An edge-case test found it.
- **A slowdown nobody asked about, found by measuring.** See "Performance".

## Quality checks

`npm run check` runs everything below, and CI runs the same command.

| Layer | What it proves | Where |
|---|---|---|
| Unit and API tests | Money rules, validation, error codes, persistence, CSV import | `tests/*.test.ts` |
| Edge cases | Rounding (every cent 1..50000 round-trips), duplicates, retries, overpayment, bad dates | `rounding`, `duplicates`, `idempotency` tests |
| Isolation tests | One user can never read, write, reconcile or replay another user's data; read-only users get no write tools | `tests/mcp.test.ts` |
| Reconciliation eval | Scores the matcher against generated data with a known right answer | `npm run eval`, `tests/eval.test.ts` |
| Guard rail tests | Hostile CSV input, rate limit, secrets, the Claude Code hooks | `guardrails`, `secrets`, `hooks` tests |
| Typecheck, build, secret scan | Types hold, the page builds, no token or key is committed | `npm run check` |

**The eval.** `evals/dataset.ts` generates a ledger and bank statement with a known correct answer (seeded, so every run is identical): payments the bank references, payments only the amount and date can match, identical-amount look-alikes, payments that never arrived, unrelated credits, and decoy credits with the same amount weeks away. `npm run eval` scores five seeds. It fails if a reference match is wrong, if anything is matched to a payment that never arrived, or if a match is labelled with the wrong method. The eval is itself tested: deliberately broken matchers (one that ignores references, one with no real date window) must fail it. That second case caught a real blind spot in the first version of the dataset, which had no decoys.
Current result on 5 seeds: 100% on all five measures. Read that as "no regressions on these scenarios", not as a general accuracy claim, because the data is synthetic.

## Guard rails

- **Untrusted bank files.** A statement's reference and order columns come back out through the API and MCP tools, so a hostile file could try to smuggle instructions to the model that reads them. References and order ids must be short plain identifiers (letters, digits and `. _ : / # -`, up to 64 characters), the free-text description column is never read, and a statement is capped at 10,000 rows. A bad row rejects the whole import.
- **Rate limit.** Each MCP user gets 120 requests a minute by default (`MCP_RATE_LIMIT` to change), answered with `429` and `Retry-After`. It is applied after authentication, so anonymous traffic cannot use up a real user's allowance. It is in memory, so it resets when the server restarts.
- **Tokens and secrets.** Hashed tokens, per-user databases, secret scan before every commit and in CI, and the Claude Code hook and deny rules above.
- **Paged, capped tool output.** `list_orders` returns at most 200 rows per call.

## Performance

I measured before changing anything. Reconciling 4,364 repayments took 923 ms, and growth was worse than linear. Profiling found two causes: the amount-and-date pass compared every repayment with every bank line, and the order summaries rescanned every repayment for every order. Recording a repayment also rescanned all ids and balances (8,000 inserts took 28 s).

The fixes are an index of bank lines by amount, one-pass summaries, and running totals and id counters in `Ledger`. Before and after, the reconciliation output was compared byte for byte on three seeded datasets and was identical. Now: 4,364 repayments in about 26 to 86 ms, 55,000 in about 0.4 s, and 5,000 inserts under 3 s as a test budget. Run `npm run bench` to measure on your machine. Timings vary by machine, so the tests use generous budgets.

## Not applicable, on purpose

- **Fine-tuning.** The project contains no model. The matcher is deterministic rules, which is what you want for money: the same input gives the same answer, and every decision can be explained.
- **An LLM-in-the-loop eval** (does an agent pick the right tool?). That needs a model key to run, which this repo does not assume. The tool contracts are tested directly instead, and it is the natural next step.

## Known limits

- **One-to-one matching only.** A single bank deposit that pays several repayments, or the reverse, is not matched.
- **No reversals, edits or refunds.** Repayments are append-only. Overpayments are rejected rather than held as credit.
- **No interest, fees or due dates**, and one currency (CAD) in the UI.
- **No auth**; it assumes a single trusted user.
- **One bank statement at a time.** Importing replaces the previous one.
- **Exceptions are shown but cannot be resolved** (accepted or written off) in the app.
- SQLite uses `node:sqlite`, which Node still labels experimental, so a warning prints on start.

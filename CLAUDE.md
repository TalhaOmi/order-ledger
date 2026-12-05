# Project: Order Ledger
Goal and metric: Track orders and repayments, reconcile them against a bank statement, and serve that through a REST API, a React page and a per-user MCP server. The invariant sum(orders) - sum(repayments) = sum(outstanding) always holds, and no user can ever see another user's data.
Stack: Node >= 22.13, TypeScript (strict), Express 4, zod, node:sqlite, React 18 + Vite, @modelcontextprotocol/sdk, Jest + Testing Library
Rules: money is integer cents everywhere, never floats (parse text with src/money.ts); tests before features, and a bug fix starts with a failing test; business rules live in src/ledger.ts and nowhere else; MCP tools never take a user id, they resolve data from the authenticated user; never read, print, log or commit tokens; never edit data/ or users.json by hand (use `npm run mcp:user` and `npm run demo:reset -- --yes`); write endpoints that a client may retry accept an idempotency key; ask before adding a dependency; Windows is the user's machine, so no bash-only scripts in package.json and launch Node directly in tests, not .bin shims
Commands: /verify, /review-diff, /add-edge-case-test, /add-mcp-tool | npm run check (typecheck + tests + web build, run before saying done) | npm test | npm run typecheck | npm run dev | npm run mcp:http | npm run mcp:user -- add|list|revoke | npm run demo:reset -- --yes | npm run check:secrets | npm run eval (reconciliation quality) | npm run bench (speed)
Review stop: anything touching auth, tokens, money math or reconciliation gets a line-by-line review (`/review-diff`) before commit.

## Layout
- src/ledger.ts rules (overpayment, duplicates, ids) | src/reconcile.ts pure matching | src/idempotency.ts safe retries | src/store.ts Memory + SQLite behind a Store interface
- src/app.ts REST | src/csv.ts statement parser | src/schemas.ts zod input | web/ React page
- src/mcp/ tokens.ts (hashed tokens) tenants.ts (one SQLite file per user) tools.ts http.ts server-stdio.ts cli.ts
- tests/ mirror src/; tests/mcp.test.ts is transpile-only because the SDK types exhaust ts-jest, so run `npm run typecheck` too

## Gotchas
- A write goes to the store first and memory second. Inside a store.transaction, if anything non-business fails, call ledger.reload().
- Errors: LedgerError carries the HTTP status (400/404/409/422); ValidationError carries a list of messages. Business failures are returned as tool errors over MCP, not thrown.
- Reconciliation: a bank line that quotes an existing repayment id is claimed by that repayment and never re-matched by amount. Amount and date matches are flagged for review, not failures.
- Idempotency keys last 24h, failed requests are not stored, and the same key with different details is a 422.
- The REST app uses data/ledger.db and the MCP server uses data/mcp/; they are separate datasets.
- Changing src/reconcile.ts or src/ledger.ts: run `npm run eval` and `npm run bench`; for a speed change, compare reconcile output before and after on seeded data (it must be byte-identical).
- Bank CSV references and order ids are untrusted: they must match SAFE_IDENTIFIER in src/csv.ts. Never widen it to allow free text.
- Do not use `pkill -f` with a pattern that also appears in your own command line.

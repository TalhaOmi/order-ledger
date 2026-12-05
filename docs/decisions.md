# Design decisions

Short records of choices that are easy to get wrong later. Newest last.

**1. Money is integer cents.** Floats cannot represent 0.29 exactly (`0.29 * 100` is `28.999999999999996`). Text is parsed with `src/money.ts` without ever becoming a float. The database also has `CHECK (amount_cents > 0)`.

**2. Rules live in `Ledger`; storage is behind a `Store`.** This keeps the rules testable with an in-memory store and lets SQLite enforce foreign keys as a second line of defence. Writes go to the store first and memory second, so a failed write cannot leave memory ahead of the database.

**3. Reconciliation never resolves anything by itself.** Reference matches are certain. Amount and date matches are flagged "please confirm", because a wrong automatic match hides a real discrepancy. A bank line that quotes an existing repayment id is claimed by it and is never re-used for another repayment.

**4. One SQLite file per MCP user.** Isolation by construction is easier to trust than a `WHERE user_id = ?` on every query. The cost: no cross-user reporting (not needed), and one file to back up per user.

**5. Stateless MCP HTTP endpoint.** A new server and transport per request, bound to the authenticated user. No session ids to steal, and nothing to clean up. The cost is that server-initiated messages are not possible, which this server does not need.

**6. Tokens are random 256-bit values, stored as SHA-256.** There is nothing to brute-force, so a slow password hash would add cost without adding safety. Comparison is constant-time and revocation takes effect immediately.

**7. Idempotency keys.** The key and the payment are written in one transaction, so a crash cannot leave a payment whose retry would be recorded again. A replay returns the stored original response. A failed request is not stored, so fixing the request and retrying with the same key works. The same key with different details is a 422. Keys are remembered for 24 hours. Per-key locking is unnecessary because the handlers are synchronous on one Node thread; a multi-process deployment would need a unique constraint race handled on insert.

**8. MCP tests are transpile-only.** The SDK's generic types exhaust ts-jest's type checker (out of memory). `npm run typecheck` still checks those files, and `npm run check` runs both.

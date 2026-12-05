---
description: Add a new MCP tool the safe way (user isolation, read/write gating, tests, README)
argument-hint: <tool_name> <what it does>
allowed-tools: Read, Edit, Write, Bash(npm run check:*), Bash(npm test:*), Bash(npm run typecheck:*)
---
Add an MCP tool to `src/mcp/tools.ts`: $ARGUMENTS

Follow these rules, they exist to keep users' data apart:
1. The tool takes NO user id or token argument. Get data only through `tenants.ledger(user.id)` / `tenants.store(user.id)`.
2. Reuse the existing domain code (`Ledger`, `reconcile`, `parseBankCsv`, `recordRepayment`). Do not duplicate business rules in the tool.
3. Read-only tools go before the `if (user.readOnly) return server;` line. Anything that writes goes after it.
4. Set annotations honestly: readOnlyHint, destructiveHint, idempotentHint. Writes that a client may retry should accept an `idempotencyKey`.
5. Wrap the body in `run("<tool>", ...)` so business errors become readable tool errors, and never put arguments or tokens in logs.
6. Money is integer cents in and out.

Then, in `tests/mcp.test.ts`, add tests that:
- a second user cannot see or change the first user's data through the new tool (use the `twoUsers()` helper),
- a read-only token does not list it if it writes (update the expected tool names list),
- invalid input returns an error rather than throwing.

Finally add a row to the tool table in the README, run `npm run check`, and summarise what you added in three lines.

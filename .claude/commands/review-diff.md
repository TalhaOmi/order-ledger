---
description: Line-by-line review of the current git diff for money, errors, auth and isolation
---
Review the current git diff (`git diff` and `git diff --staged`) line by line. Do not edit anything.

Check, in this order:
1. Money math: any float, `Math.round`, `parseFloat`, or arithmetic on amounts that is not integer cents.
2. Error codes: 400 validation, 404 unknown order, 409 duplicate id or overpayment, 413 too large, 422 reused idempotency key. Is each failure mapped to the right one?
3. Auth and tokens: anything that logs, returns or stores a token or the contents of users.json; hashes compared without `timingSafeEqual`.
4. Per-user isolation: any MCP tool or code path that takes a user id, shares a store between users, or lets a read-only user reach a write tool.
5. Logic errors the tests would miss: retries, partial failure inside a transaction, memory ahead of the database, ordering, time zones, off-by-one on dates.

Report findings as `file:line, problem, why the current tests would not catch it`. If a point is fine, say so in one line. End with the single riskiest line in the diff.

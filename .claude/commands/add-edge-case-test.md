---
description: Write a Jest test for one ledger rule covering rounding, duplicates, retries, overpayment and bad dates
argument-hint: <the rule, e.g. "repayment cannot exceed the order total">
---
The rule: $ARGUMENTS

Write Jest tests for this rule in the matching file under `tests/`. Cover each of these, skipping one only if it cannot apply (and say why):
- Rounding: amounts such as 0.29, 1.15, 4.35 and fractional cents (1.005) must be exact or refused.
- Duplicate request: the same id or the same details sent twice.
- Retry: the same request with the same Idempotency-Key returns the first result, and a different request with that key is a 422.
- Overpayment: one cent over fails with 409; exactly the balance succeeds.
- Bad dates: 2026-02-30, 2026-13-01, empty, wrong format.

Run the new tests first against the unchanged code and show which fail. Do not change source to make them pass unless I ask. Money is integer cents.

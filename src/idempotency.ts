import { createHash } from "node:crypto";
import { LedgerError, ValidationError } from "./errors";
import { Ledger } from "./ledger";
import { RepaymentInput } from "./schemas";
import { Store } from "./store";

/** Visible ASCII, no spaces, 1-255 chars (UUIDs and random strings both fit). */
export const IDEMPOTENCY_KEY = /^[\x21-\x7E]{1,255}$/;

export interface RepaymentOutcome {
  status: number;
  body: { repayment: unknown } & Record<string, unknown>;
  /** True when this is a stored answer to a retry; nothing new was written. */
  replayed: boolean;
}

/** Key order must not matter, so `{a,b}` and `{b,a}` hash the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const hashRequest = (input: unknown): string => createHash("sha256").update(canonical(input)).digest("hex");

/**
 * Records a repayment, safely retryable when an Idempotency-Key is given.
 *
 *  - Same key, same request: nothing is written; the original response is returned (replayed).
 *  - Same key, different request: rejected (422), because the client has a bug.
 *  - New key: the repayment and the key are saved in ONE transaction, so a crash can never leave
 *    a repayment without its key (which would let a retry double-charge).
 *  - Failed requests are not remembered, so a retry after fixing the problem works normally.
 *  - A different key means a different payment, even if the details are identical.
 */
export function recordRepayment(ledger: Ledger, store: Store, input: RepaymentInput, key?: string, now = Date.now()): RepaymentOutcome {
  const create = () => {
    const repayment = ledger.createRepayment(input);
    return { ...ledger.summary(repayment.orderId), repayment };
  };

  if (key === undefined) return { status: 201, body: create(), replayed: false };

  if (!IDEMPOTENCY_KEY.test(key)) {
    throw new ValidationError(["Idempotency-Key must be 1-255 visible ASCII characters with no spaces"]);
  }
  const requestHash = hashRequest(input);

  const existing = store.getIdempotency(key, now);
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new LedgerError("Idempotency-Key was already used with a different request", 422);
    }
    return { status: existing.status, body: JSON.parse(existing.body), replayed: true };
  }

  try {
    const body = store.transaction(() => {
      const created = create();
      store.saveIdempotency({ key, requestHash, status: 201, body: JSON.stringify(created), createdAt: now });
      return created;
    });
    return { status: 201, body, replayed: false };
  } catch (e) {
    // Business-rule errors happen before anything is written. Anything else may have left the
    // in-memory ledger ahead of a rolled-back database, so rebuild it from the database.
    if (!(e instanceof LedgerError || e instanceof ValidationError)) ledger.reload();
    throw e;
  }
}

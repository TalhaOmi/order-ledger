/** All money is integer cents to avoid floating point drift. */
export type Cents = number;

export interface Order {
  id: string;
  customer: string;
  amountCents: Cents;
  createdAt: string; // YYYY-MM-DD
}

export interface Repayment {
  id: string;
  orderId: string;
  amountCents: Cents;
  paidAt: string; // YYYY-MM-DD
}

export type OrderStatus = "unpaid" | "partial" | "paid";

export interface OrderSummary {
  order: Order;
  paidCents: Cents;
  outstandingCents: Cents;
  status: OrderStatus;
}

/** A credit line from an external source (bank export, payment processor). */
export interface BankLine {
  ref?: string; // bank reference; equals Repayment.id when the payer quoted it
  orderId?: string;
  amountCents: Cents;
  date: string; // YYYY-MM-DD
}

export interface Match {
  repaymentId: string;
  bankRef?: string;
  /** "ref": same reference. "amount-date": same amount (and order if given) within the date tolerance. */
  method: "ref" | "amount-date";
  dayDifference?: number;
}

export interface Mismatch {
  ref: string;
  ledgerCents: Cents;
  bankCents: Cents;
}

export interface ReconciliationReport {
  ok: boolean;
  toleranceDays: number;
  matches: Match[];
  missingInBank: string[]; // repayment ids in the ledger, not found in the bank
  missingInLedger: BankLine[]; // bank credits with no ledger repayment
  amountMismatches: Mismatch[];
  orderMismatches: string[]; // same ref but different order
  duplicateBankRefs: string[]; // a reference that appears more than once in the bank file
  totals: { ledgerCents: Cents; bankCents: Cents; differenceCents: Cents };
  invariant: { ordersCents: Cents; repaymentsCents: Cents; outstandingCents: Cents; holds: boolean };
}

/** A remembered outcome for an Idempotency-Key, so a retried request gets the original answer. */
export interface IdempotencyRecord {
  key: string;
  /** sha256 of the request, to catch a key being reused for a different request. */
  requestHash: string;
  status: number;
  /** The original response body, as JSON text. */
  body: string;
  createdAt: number; // epoch ms
}

import { Ledger } from "../src/ledger";

export function basicLedger(): Ledger {
  const l = new Ledger();
  l.addOrder({ id: "O1", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
  l.addRepayment({ id: "P1", orderId: "O1", amountCents: 3_000, paidAt: "2026-01-02" });
  l.addRepayment({ id: "P2", orderId: "O1", amountCents: 2_000, paidAt: "2026-01-10" });
  return l;
}

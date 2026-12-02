import { Ledger } from "./ledger";
import { Store } from "./store";
import { BankLine } from "./types";

/** Demo data. The bank side has deliberate problems so the reconciliation view has something to show. */
export function seedLedger(store: Store): Ledger {
  const l = new Ledger(store);
  seedDemoInto(l);
  return l;
}

export function seedDemoInto(l: Ledger): void {
  l.addOrder({ id: "ORD-1001", customer: "Northwind Builders", amountCents: 250_000, createdAt: "2026-10-01" });
  l.addOrder({ id: "ORD-1002", customer: "Lakeshore Supply", amountCents: 120_050, createdAt: "2026-10-08" });
  l.addOrder({ id: "ORD-1003", customer: "Northwind Builders", amountCents: 75_000, createdAt: "2026-10-15" });
  l.addRepayment({ id: "PAY-2001", orderId: "ORD-1001", amountCents: 100_000, paidAt: "2026-10-10" });
  l.addRepayment({ id: "PAY-2002", orderId: "ORD-1001", amountCents: 150_000, paidAt: "2026-10-20" });
  l.addRepayment({ id: "PAY-2003", orderId: "ORD-1002", amountCents: 60_000, paidAt: "2026-10-18" });
  l.addRepayment({ id: "PAY-2004", orderId: "ORD-1003", amountCents: 25_000, paidAt: "2026-10-25" });
  l.addRepayment({ id: "PAY-2005", orderId: "ORD-1002", amountCents: 10_000, paidAt: "2026-11-02" });
}

export const SEED_BANK: BankLine[] = [
  { ref: "PAY-2001", orderId: "ORD-1001", amountCents: 100_000, date: "2026-10-10" }, // exact
  { ref: "PAY-2002", orderId: "ORD-1001", amountCents: 150_000, date: "2026-10-21" }, // exact
  { ref: "PAY-2003", orderId: "ORD-1002", amountCents: 58_000, date: "2026-10-18" }, // amount differs
  { amountCents: 25_000, date: "2026-10-27" }, // no reference: matched on amount + date
  { ref: "TXN-778", amountCents: 9_900, date: "2026-11-05" } // unknown credit; PAY-2005 never arrived
];

export function seedBank(store: Store): void {
  store.replaceBankLines(SEED_BANK);
}

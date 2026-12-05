import { Ledger } from "../src/ledger";
import { MemoryStore } from "../src/store";
import { BankLine } from "../src/types";

/** Small deterministic PRNG (mulberry32) so every run sees the same data. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type Truth = "ref" | "amount-date" | "missing" | "ambiguous";
export interface Dataset {
  ledger: Ledger;
  bank: BankLine[];
  /** repayment id -> what a correct reconciliation does with it */
  truth: Map<string, Truth>;
  /** repayment id -> bank index it truly belongs to (absent when missing) */
  trueBank: Map<string, number>;
  /** bank credits that belong to no repayment, including decoys (same amount as a missing payment, weeks away) */
  unknownCredits: number;
}

/**
 * Builds a ledger plus a bank statement whose right answer is known.
 *  - ref: bank line quotes the repayment id
 *  - amount-date: no reference, unique amount, date shifted 0..3 days
 *  - ambiguous: two repayments with the same amount and no references (the matcher can only guess by date)
 *  - missing: payment never reached the bank (sometimes with a look-alike decoy credit far outside the date window)
 * Plus unrelated credits that belong to no repayment.
 */
export function buildDataset(seed: number, n: number): Dataset {
  const rand = rng(seed);
  const ledger = new Ledger(new MemoryStore());
  const bank: BankLine[] = [];
  const truth = new Map<string, Truth>();
  const trueBank = new Map<string, number>();
  const usedAmounts = new Set<number>();
  const uniqueAmount = () => {
    let c: number;
    do c = 100 + Math.floor(rand() * 5_000_000);
    while (usedAmounts.has(c));
    usedAmounts.add(c);
    return c;
  };

  let decoys = 0;
  let day = 0;
  const base = "2026-01-01";
  const orders: string[] = [];
  const order = (cents: number) => {
    const o = ledger.createOrder({ customer: `Customer ${orders.length}`, amountCents: cents, createdAt: base });
    orders.push(o.id);
    return o.id;
  };
  const pay = (orderId: string, cents: number, paidAt: string) => ledger.createRepayment({ orderId, amountCents: cents, paidAt });

  for (let i = 0; i < n; i++) {
    const kind = rand();
    const paidAt = addDays(base, 1 + (day++ % 300));
    if (kind < 0.45) {
      const c = uniqueAmount();
      const r = pay(order(c), c, paidAt);
      truth.set(r.id, "ref");
      trueBank.set(r.id, bank.length);
      bank.push({ ref: r.id, amountCents: c, date: addDays(paidAt, Math.floor(rand() * 4)) });
    } else if (kind < 0.8) {
      const c = uniqueAmount();
      const r = pay(order(c), c, paidAt);
      truth.set(r.id, "amount-date");
      trueBank.set(r.id, bank.length);
      bank.push({ amountCents: c, date: addDays(paidAt, Math.floor(rand() * 4)) });
    } else if (kind < 0.9) {
      const c = uniqueAmount();
      const r = pay(order(c), c, paidAt);
      truth.set(r.id, "missing");
      // Decoy: a credit of the same amount 20+ days later. A correct matcher must NOT pair it with the missing payment.
      if (rand() < 0.5) {
        bank.push({ amountCents: c, date: addDays(paidAt, 20 + Math.floor(rand() * 10)) });
        decoys++;
      }
    } else {
      // two identical-amount payments a week apart, no references: only the date can separate them
      const c = uniqueAmount();
      const o = order(c * 2);
      const p1 = pay(o, c, paidAt);
      const p2 = pay(o, c, addDays(paidAt, 7));
      truth.set(p1.id, "ambiguous");
      truth.set(p2.id, "ambiguous");
      trueBank.set(p1.id, bank.length);
      bank.push({ amountCents: c, date: paidAt });
      trueBank.set(p2.id, bank.length);
      bank.push({ amountCents: c, date: addDays(paidAt, 7) });
    }
  }
  const unknownCredits = Math.max(1, Math.floor(n * 0.05));
  for (let i = 0; i < unknownCredits; i++) bank.push({ amountCents: uniqueAmount(), date: addDays(base, 1 + Math.floor(rand() * 300)) });
  return { ledger, bank, truth, trueBank, unknownCredits: unknownCredits + decoys };
}

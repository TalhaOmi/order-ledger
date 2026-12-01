import { Ledger } from "../src/ledger";
import { reconcile } from "../src/reconcile";
import { SEED_BANK, seedLedger } from "../src/seed";
import { MemoryStore } from "../src/store";
import { BankLine } from "../src/types";
import { basicLedger } from "./helpers";

const exact: BankLine[] = [
  { ref: "P1", orderId: "O1", amountCents: 3_000, date: "2026-01-02" },
  { ref: "P2", orderId: "O1", amountCents: 2_000, date: "2026-01-10" }
];

describe("reconcile: reference pass", () => {
  it("is ok when ledger and bank agree", () => {
    const r = reconcile(basicLedger(), exact);
    expect(r.ok).toBe(true);
    expect(r.matches).toEqual([
      { repaymentId: "P1", bankRef: "P1", method: "ref" },
      { repaymentId: "P2", bankRef: "P2", method: "ref" }
    ]);
    expect(r.totals.differenceCents).toBe(0);
    expect(r.invariant).toMatchObject({ ordersCents: 10_000, repaymentsCents: 5_000, outstandingCents: 5_000, holds: true });
  });

  it("flags a payment missing from the bank", () => {
    const r = reconcile(basicLedger(), [exact[0]!]);
    expect(r.ok).toBe(false);
    expect(r.missingInBank).toEqual(["P2"]);
    expect(r.totals.differenceCents).toBe(2_000);
  });

  it("flags a bank credit missing from the ledger", () => {
    const extra: BankLine = { ref: "X9", amountCents: 500, date: "2026-02-01" };
    const r = reconcile(basicLedger(), [...exact, extra]);
    expect(r.ok).toBe(false);
    expect(r.missingInLedger).toEqual([extra]);
    expect(r.totals.differenceCents).toBe(-500);
  });

  it("flags amount and order mismatches instead of re-matching them", () => {
    const r = reconcile(basicLedger(), [
      { ref: "P1", amountCents: 2_900, date: "2026-01-02" },
      { ref: "P2", orderId: "OTHER", amountCents: 2_000, date: "2026-01-10" }
    ]);
    expect(r.ok).toBe(false);
    expect(r.amountMismatches).toEqual([{ ref: "P1", ledgerCents: 3_000, bankCents: 2_900 }]);
    expect(r.orderMismatches).toEqual(["P2"]);
    expect(r.missingInBank).toEqual([]);
    expect(r.missingInLedger).toEqual([]);
  });

  it("fails on a repeated bank reference and does not call the repeat an unknown credit", () => {
    const r = reconcile(basicLedger(), [exact[0]!, exact[0]!, exact[1]!]);
    expect(r.ok).toBe(false);
    expect(r.duplicateBankRefs).toEqual(["P1"]);
    expect(r.missingInLedger).toEqual([]);
    expect(r.totals.differenceCents).toBe(-3_000);
  });
});

describe("reconcile: amount + date pass", () => {
  it("matches a reference-less credit with the same amount inside the tolerance", () => {
    const r = reconcile(basicLedger(), [exact[0]!, { amountCents: 2_000, date: "2026-01-12" }]);
    expect(r.ok).toBe(true);
    expect(r.matches[1]).toEqual({ repaymentId: "P2", bankRef: undefined, method: "amount-date", dayDifference: 2 });
  });

  it("does not match outside the tolerance, and tolerance is adjustable", () => {
    const bank = [exact[0]!, { amountCents: 2_000, date: "2026-01-20" }];
    const strict = reconcile(basicLedger(), bank);
    expect(strict.ok).toBe(false);
    expect(strict.missingInBank).toEqual(["P2"]);
    expect(strict.missingInLedger).toHaveLength(1);
    expect(reconcile(basicLedger(), bank, { toleranceDays: 10 }).ok).toBe(true);
  });

  it("a bank line that names a different order never matches by amount", () => {
    const r = reconcile(basicLedger(), [exact[0]!, { orderId: "O9", amountCents: 2_000, date: "2026-01-10" }]);
    expect(r.ok).toBe(false);
  });

  it("pairs one-to-one, closest date first", () => {
    const l = new Ledger(new MemoryStore());
    l.addOrder({ id: "O1", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
    l.addRepayment({ id: "A", orderId: "O1", amountCents: 1_000, paidAt: "2026-01-05" });
    l.addRepayment({ id: "B", orderId: "O1", amountCents: 1_000, paidAt: "2026-01-06" });
    const r = reconcile(l, [{ amountCents: 1_000, date: "2026-01-06" }], { toleranceDays: 3 });
    expect(r.matches).toEqual([{ repaymentId: "B", bankRef: undefined, method: "amount-date", dayDifference: 0 }]);
    expect(r.missingInBank).toEqual(["A"]); // only one bank credit, so only one can match
  });

  it("a bank line quoting another repayment's id is never re-used for a different repayment", () => {
    // P1's bank line is claimed by P1 (amount mismatch). P2 has the same amount as that line but must not steal it.
    const l = new Ledger(new MemoryStore());
    l.addOrder({ id: "O1", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
    l.addRepayment({ id: "P1", orderId: "O1", amountCents: 1_000, paidAt: "2026-01-02" });
    l.addRepayment({ id: "P2", orderId: "O1", amountCents: 900, paidAt: "2026-01-02" });
    const r = reconcile(l, [{ ref: "P1", amountCents: 900, date: "2026-01-02" }]);
    expect(r.amountMismatches).toEqual([{ ref: "P1", ledgerCents: 1_000, bankCents: 900 }]);
    expect(r.missingInBank).toEqual(["P2"]);
  });
});

describe("reconcile: demo data", () => {
  it("reports one of each kind of problem", () => {
    const r = reconcile(seedLedger(new MemoryStore()), SEED_BANK);
    expect(r.ok).toBe(false);
    expect(r.matches.map((m) => [m.repaymentId, m.method])).toEqual([
      ["PAY-2001", "ref"],
      ["PAY-2002", "ref"],
      ["PAY-2004", "amount-date"]
    ]);
    expect(r.amountMismatches.map((m) => m.ref)).toEqual(["PAY-2003"]);
    expect(r.missingInBank).toEqual(["PAY-2005"]);
    expect(r.missingInLedger.map((b) => b.ref)).toEqual(["TXN-778"]);
    expect(r.invariant.holds).toBe(true);
  });
});

import { parseBankCsv } from "../src/csv";
import { Ledger } from "../src/ledger";
import { reconcile } from "../src/reconcile";

function twoEqualPayments() {
  const l = new Ledger();
  l.addOrder({ id: "O", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
  l.addRepayment({ id: "P1", orderId: "O", amountCents: 1_000, paidAt: "2026-01-05" });
  l.addRepayment({ id: "P2", orderId: "O", amountCents: 1_000, paidAt: "2026-01-05" });
  return l;
}

describe("duplicates in reconciliation", () => {
  it("two identical payments match two identical bank credits one-to-one", () => {
    const r = reconcile(twoEqualPayments(), [
      { amountCents: 1_000, date: "2026-01-05" },
      { amountCents: 1_000, date: "2026-01-05" }
    ]);
    expect(r.ok).toBe(true);
    expect(r.matches).toHaveLength(2);
  });

  it("one bank credit cannot cover two identical payments", () => {
    const r = reconcile(twoEqualPayments(), [{ amountCents: 1_000, date: "2026-01-05" }]);
    expect(r.ok).toBe(false);
    expect(r.matches).toHaveLength(1);
    expect(r.missingInBank).toHaveLength(1);
  });

  it("two bank credits for one payment leaves one unexplained credit", () => {
    const l = new Ledger();
    l.addOrder({ id: "O", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
    l.addRepayment({ id: "P1", orderId: "O", amountCents: 1_000, paidAt: "2026-01-05" });
    const r = reconcile(l, [
      { amountCents: 1_000, date: "2026-01-05" },
      { amountCents: 1_000, date: "2026-01-05" }
    ]);
    expect(r.ok).toBe(false);
    expect(r.missingInLedger).toHaveLength(1);
    expect(r.totals.differenceCents).toBe(-1_000);
  });

  it("identical CSV rows without a reference are kept as two credits, not collapsed", () => {
    const lines = parseBankCsv("date,amount\n2026-01-05,10.00\n2026-01-05,10.00\n");
    expect(lines).toHaveLength(2);
  });

  it("the same bank reference twice is flagged even when both lines agree with the ledger", () => {
    const l = new Ledger();
    l.addOrder({ id: "O", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
    l.addRepayment({ id: "P1", orderId: "O", amountCents: 1_000, paidAt: "2026-01-05" });
    const line = { ref: "P1", amountCents: 1_000, date: "2026-01-05" };
    const r = reconcile(l, [line, line]);
    expect(r.ok).toBe(false);
    expect(r.duplicateBankRefs).toEqual(["P1"]);
  });
});

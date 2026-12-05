import { Ledger } from "../src/ledger";
import { parseMoneyToCents } from "../src/money";
import { reconcile } from "../src/reconcile";

describe("rounding: money never touches floating point", () => {
  it("every amount from $0.01 to $500.00 survives text -> cents -> text", () => {
    for (let c = 1; c <= 50_000; c++) {
      const text = (c / 100).toFixed(2);
      expect(parseMoneyToCents(text)).toBe(c);
    }
  });

  it.each([
    ["0.29", 29], // 0.29 * 100 === 28.999999999999996 in floating point
    ["1.15", 115], // 1.15 * 100 === 114.99999999999999
    ["4.35", 435], // 4.35 * 100 === 434.99999999999994
    ["8.2", 820],
    ["19.99", 1999],
    ["1,000.5", 100_050]
  ])("%s is exactly %d cents", (text, cents) => expect(parseMoneyToCents(text)).toBe(cents));

  it.each(["1.005", "0.001", "2.999", "1e2", "0x10", "NaN", "Infinity", "90071992547409.93"])("refuses %j instead of rounding it", (text) =>
    expect(parseMoneyToCents(text)).toBeNull()
  );

  it("a thousand 1-cent repayments add up exactly and close the order", () => {
    const l = new Ledger();
    l.addOrder({ id: "O", customer: "A", amountCents: 1_000, createdAt: "2026-01-01" });
    for (let i = 0; i < 1_000; i++) l.addRepayment({ id: `P${i}`, orderId: "O", amountCents: 1, paidAt: "2026-01-02" });
    expect(l.summary("O")).toMatchObject({ paidCents: 1_000, outstandingCents: 0, status: "paid" });
    expect(() => l.addRepayment({ id: "P-extra", orderId: "O", amountCents: 1, paidAt: "2026-01-02" })).toThrow(/exceeds outstanding 0/);
  });

  it("splitting an order into three instalments leaves no lost or invented cent", () => {
    const total = 10_000;
    const base = Math.floor(total / 3);
    const parts = [base, base, total - 2 * base]; // 3333, 3333, 3334: the remainder goes on the last one
    const l = new Ledger();
    l.addOrder({ id: "O", customer: "A", amountCents: total, createdAt: "2026-01-01" });
    parts.forEach((a, i) => l.addRepayment({ id: `P${i}`, orderId: "O", amountCents: a, paidAt: "2026-01-02" }));
    expect(l.summary("O").status).toBe("paid");
    const r = reconcile(l, parts.map((a, i) => ({ ref: `P${i}`, amountCents: a, date: "2026-01-02" })));
    expect(r.ok).toBe(true);
    expect(r.invariant).toMatchObject({ ordersCents: 10_000, repaymentsCents: 10_000, outstandingCents: 0, holds: true });
  });

  it("the ledger refuses fractional or unsafe cent amounts outright", () => {
    const l = new Ledger();
    expect(() => l.addOrder({ id: "A", customer: "x", amountCents: 0.1 + 0.2, createdAt: "2026-01-01" })).toThrow(/positive integer/);
    expect(() => l.addOrder({ id: "B", customer: "x", amountCents: Number.MAX_SAFE_INTEGER + 2, createdAt: "2026-01-01" })).toThrow(/positive integer/);
    expect(() => l.addOrder({ id: "C", customer: "x", amountCents: NaN, createdAt: "2026-01-01" })).toThrow(/positive integer/);
  });
});

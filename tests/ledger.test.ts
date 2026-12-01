import { LedgerError } from "../src/errors";
import { Ledger } from "../src/ledger";
import { SqliteStore } from "../src/store";

const order = (id = "O1", amountCents = 10_000) => ({ id, customer: "Acme", amountCents, createdAt: "2026-01-01" });
const pay = (id: string, orderId = "O1", amountCents = 1_000) => ({ id, orderId, amountCents, paidAt: "2026-01-02" });

describe("Ledger rules", () => {
  let ledger: Ledger;
  beforeEach(() => {
    ledger = new Ledger();
    ledger.addOrder(order());
  });

  it("starts unpaid with the full amount outstanding", () => {
    expect(ledger.summary("O1")).toMatchObject({ paidCents: 0, outstandingCents: 10_000, status: "unpaid" });
  });

  it("tracks partial then full payment", () => {
    ledger.addRepayment(pay("P1", "O1", 4_000));
    expect(ledger.summary("O1").status).toBe("partial");
    ledger.addRepayment(pay("P2", "O1", 6_000));
    expect(ledger.summary("O1")).toMatchObject({ outstandingCents: 0, status: "paid" });
  });

  it("rejects overpayment with a 409 and stores nothing", () => {
    expect.assertions(3);
    try {
      ledger.addRepayment(pay("P1", "O1", 10_001));
    } catch (e) {
      expect(e).toBeInstanceOf(LedgerError);
      expect((e as LedgerError).status).toBe(409);
    }
    expect(ledger.getRepayments()).toHaveLength(0);
  });

  it("rejects duplicates, unknown orders, bad amounts and bad dates", () => {
    ledger.addRepayment(pay("P1"));
    expect(() => ledger.addRepayment(pay("P1"))).toThrow(/Duplicate repayment/);
    expect(() => ledger.addOrder(order())).toThrow(/Duplicate order/);
    expect(() => ledger.addRepayment(pay("P2", "NOPE"))).toThrow(/Unknown order/);
    expect(() => ledger.addRepayment(pay("P3", "O1", 0))).toThrow(/positive/);
    expect(() => ledger.addRepayment(pay("P4", "O1", 10.5))).toThrow(/positive/);
    expect(() => ledger.addOrder(order("O2", -5))).toThrow(/positive/);
    expect(() => ledger.addRepayment({ ...pay("P5"), paidAt: "2026-02-30" })).toThrow(/YYYY-MM-DD/);
  });

  it("does not let callers mutate stored records", () => {
    const o = order("O3", 500);
    ledger.addOrder(o);
    o.amountCents = 999_999;
    ledger.getOrders()[0]!.amountCents = 1;
    expect(ledger.summary("O3").order.amountCents).toBe(500);
    expect(ledger.summary("O1").order.amountCents).toBe(10_000);
  });

  it("generates the next ids after the highest existing one", () => {
    const l = new Ledger();
    expect(l.nextId("ORD")).toBe("ORD-1001");
    l.addOrder(order("ORD-1050"));
    expect(l.nextId("ORD")).toBe("ORD-1051");
    expect(l.nextId("PAY")).toBe("PAY-2001");
    l.addOrder(order("custom-id"));
    expect(l.nextId("ORD")).toBe("ORD-1051"); // non-matching ids are ignored
  });

  it("createOrder / createRepayment fill id and date defaults", () => {
    const o = ledger.createOrder({ customer: "New", amountCents: 500 });
    expect(o.id).toBe("ORD-1001");
    expect(o.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const r = ledger.createRepayment({ orderId: o.id, amountCents: 100 });
    expect(r.id).toBe("PAY-2001");
  });
});

describe("Ledger persistence", () => {
  it("reloads orders and repayments from SQLite", () => {
    const store = new SqliteStore(":memory:");
    const a = new Ledger(store);
    a.addOrder(order());
    a.addRepayment(pay("P1", "O1", 2_500));

    const b = new Ledger(store); // same store, fresh Ledger = a restart
    expect(b.summary("O1")).toMatchObject({ paidCents: 2_500, outstandingCents: 7_500, status: "partial" });
  });

  it("does not change memory when the store write fails", () => {
    const store = new SqliteStore(":memory:");
    const l = new Ledger(store);
    l.addOrder(order());
    jest.spyOn(store, "insertRepayment").mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(() => l.addRepayment(pay("P1"))).toThrow("disk full");
    expect(l.getRepayments()).toHaveLength(0);
    expect(l.summary("O1").paidCents).toBe(0);
  });
});

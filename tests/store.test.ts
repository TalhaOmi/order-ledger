import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "../src/ledger";
import { SqliteStore } from "../src/store";

describe("SqliteStore", () => {
  it("persists across reopen of a file database", () => {
    const dir = mkdtempSync(join(tmpdir(), "ledger-"));
    const file = join(dir, "nested", "ledger.db");
    try {
      const s1 = new SqliteStore(file);
      const l1 = new Ledger(s1);
      l1.addOrder({ id: "O1", customer: "A", amountCents: 5_000, createdAt: "2026-01-01" });
      l1.addRepayment({ id: "P1", orderId: "O1", amountCents: 1_000, paidAt: "2026-01-02" });
      s1.replaceBankLines([{ ref: "P1", amountCents: 1_000, date: "2026-01-02" }, { amountCents: 7, date: "2026-01-03" }]);
      s1.close();

      const s2 = new SqliteStore(file);
      expect(new Ledger(s2).summary("O1").paidCents).toBe(1_000);
      expect(s2.bankLines()).toEqual([{ ref: "P1", amountCents: 1_000, date: "2026-01-02" }, { amountCents: 7, date: "2026-01-03" }]);
      s2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces foreign keys and positive amounts at the database level", () => {
    const s = new SqliteStore(":memory:");
    expect(() => s.insertRepayment({ id: "P", orderId: "missing", amountCents: 1, paidAt: "2026-01-01" })).toThrow();
    s.insertOrder({ id: "O", customer: "A", amountCents: 10, createdAt: "2026-01-01" });
    expect(() => s.insertRepayment({ id: "P", orderId: "O", amountCents: 0, paidAt: "2026-01-01" })).toThrow();
  });

  it("replaceBankLines is atomic", () => {
    const s = new SqliteStore(":memory:");
    s.replaceBankLines([{ amountCents: 100, date: "2026-01-01" }]);
    // amount 0 violates the CHECK constraint half way through the batch
    expect(() => s.replaceBankLines([{ amountCents: 5, date: "2026-01-02" }, { amountCents: 0, date: "2026-01-03" }])).toThrow();
    expect(s.bankLines()).toEqual([{ amountCents: 100, date: "2026-01-01" }]);
  });
});

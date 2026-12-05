import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { LedgerError, ValidationError } from "../src/errors";
import { hashRequest, recordRepayment } from "../src/idempotency";
import { Ledger } from "../src/ledger";
import { seedBank, seedLedger } from "../src/seed";
import { IDEMPOTENCY_TTL_MS, SqliteStore } from "../src/store";

const HOUR = 60 * 60 * 1000;

function setup() {
  const store = new SqliteStore(":memory:");
  const ledger = new Ledger(store);
  ledger.addOrder({ id: "O1", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
  return { store, ledger };
}
const input = (amountCents = 1_000) => ({ orderId: "O1", amountCents, paidAt: "2026-01-02" });

describe("recordRepayment: retries", () => {
  it("a retried request with the same key records ONE payment and returns the original answer", () => {
    const { store, ledger } = setup();
    const first = recordRepayment(ledger, store, input(), "key-1");
    const retry = recordRepayment(ledger, store, input(), "key-1");

    expect(first).toMatchObject({ status: 201, replayed: false });
    expect(retry).toMatchObject({ status: 201, replayed: true });
    expect(retry.body).toEqual(first.body);
    expect(ledger.getRepayments()).toHaveLength(1);
    expect(ledger.summary("O1").paidCents).toBe(1_000); // not 2_000
  });

  it("the replay is the ORIGINAL snapshot, even after other payments changed the balance", () => {
    const { store, ledger } = setup();
    const first = recordRepayment(ledger, store, input(1_000), "key-1");
    recordRepayment(ledger, store, input(2_000), "key-2");
    const retry = recordRepayment(ledger, store, input(1_000), "key-1");
    expect(retry.body).toEqual(first.body);
    expect((retry.body as unknown as { paidCents: number }).paidCents).toBe(1_000);
    expect(ledger.summary("O1").paidCents).toBe(3_000);
  });

  it("the same key with a different request is rejected and writes nothing", () => {
    const { store, ledger } = setup();
    recordRepayment(ledger, store, input(1_000), "key-1");
    expect.assertions(4);
    try {
      recordRepayment(ledger, store, input(5_000), "key-1");
    } catch (e) {
      expect(e).toBeInstanceOf(LedgerError);
      expect((e as LedgerError).status).toBe(422);
      expect((e as LedgerError).message).toMatch(/different request/);
    }
    expect(ledger.getRepayments()).toHaveLength(1);
  });

  it("key order inside the request does not matter", () => {
    expect(hashRequest({ a: 1, b: 2 })).toBe(hashRequest({ b: 2, a: 1 }));
    expect(hashRequest({ a: 1, b: undefined })).toBe(hashRequest({ a: 1 }));
    expect(hashRequest({ a: 1 })).not.toBe(hashRequest({ a: 2 }));
  });

  it("a failed request is not remembered, so the same key works once the problem is fixed", () => {
    const { store, ledger } = setup();
    expect(() => recordRepayment(ledger, store, input(99_999), "key-1")).toThrow(/exceeds outstanding/);
    expect(store.getIdempotency("key-1")).toBeUndefined();
    const ok = recordRepayment(ledger, store, input(1_000), "key-1"); // same key, corrected request
    expect(ok.replayed).toBe(false);
    expect(ledger.getRepayments()).toHaveLength(1);
  });

  it("rejects malformed keys", () => {
    const { store, ledger } = setup();
    for (const bad of ["", "has space", "x".repeat(256), "tab\there", "ünïcode"]) {
      expect(() => recordRepayment(ledger, store, input(), bad)).toThrow(ValidationError);
    }
    expect(ledger.getRepayments()).toHaveLength(0);
  });

  it("forgets keys after 24 hours", () => {
    const { store, ledger } = setup();
    const t0 = Date.parse("2026-01-02T00:00:00Z");
    const a = recordRepayment(ledger, store, input(), "key-1", t0);
    expect(recordRepayment(ledger, store, input(), "key-1", t0 + IDEMPOTENCY_TTL_MS - HOUR).replayed).toBe(true);
    const b = recordRepayment(ledger, store, input(), "key-1", t0 + IDEMPOTENCY_TTL_MS + HOUR);
    expect(b.replayed).toBe(false);
    expect(ledger.getRepayments()).toHaveLength(2);
    expect(b.body.repayment).not.toEqual(a.body.repayment);
  });
});

describe("recordRepayment: duplicates", () => {
  it("without a key, identical requests are two real payments (two instalments of the same size)", () => {
    const { store, ledger } = setup();
    recordRepayment(ledger, store, input(1_000));
    recordRepayment(ledger, store, input(1_000));
    expect(ledger.summary("O1").paidCents).toBe(2_000);
  });

  it("different keys with identical details are different payments", () => {
    const { store, ledger } = setup();
    recordRepayment(ledger, store, input(1_000), "key-a");
    recordRepayment(ledger, store, input(1_000), "key-b");
    expect(ledger.getRepayments()).toHaveLength(2);
  });

  it("an explicit repayment id that already exists is still rejected, with or without a key", () => {
    const { store, ledger } = setup();
    recordRepayment(ledger, store, { ...input(), id: "PAY-FIXED" }, "key-1");
    expect(() => recordRepayment(ledger, store, { ...input(), id: "PAY-FIXED" }, "key-2")).toThrow(/Duplicate repayment id/);
  });
});

describe("recordRepayment: crashes and restarts", () => {
  it("if saving the key fails, the payment is rolled back too and a later retry succeeds exactly once", () => {
    const { store, ledger } = setup();
    const spy = jest.spyOn(store, "saveIdempotency").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => recordRepayment(ledger, store, input(), "key-1")).toThrow("disk full");
    spy.mockRestore();

    expect(store.repayments()).toHaveLength(0); // database rolled back
    expect(ledger.getRepayments()).toHaveLength(0); // memory reloaded, not left ahead of the database
    expect(ledger.summary("O1").paidCents).toBe(0);

    expect(recordRepayment(ledger, store, input(), "key-1").replayed).toBe(false);
    expect(recordRepayment(ledger, store, input(), "key-1").replayed).toBe(true);
    expect(store.repayments()).toHaveLength(1);
  });

  it("a retry after a server restart still replays (keys live in the database)", () => {
    const dir = mkdtempSync(join(tmpdir(), "idem-"));
    const file = join(dir, "l.db");
    try {
      const s1 = new SqliteStore(file);
      const l1 = new Ledger(s1);
      l1.addOrder({ id: "O1", customer: "A", amountCents: 10_000, createdAt: "2026-01-01" });
      const first = recordRepayment(l1, s1, input(), "key-1");
      s1.close();

      const s2 = new SqliteStore(file);
      const retry = recordRepayment(new Ledger(s2), s2, input(), "key-1");
      expect(retry.replayed).toBe(true);
      expect(retry.body).toEqual(first.body);
      expect(s2.repayments()).toHaveLength(1);
      s2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("POST /api/repayments with Idempotency-Key", () => {
  let server: Server;
  let base: string;
  let store: SqliteStore;

  beforeEach(() => {
    store = new SqliteStore(":memory:");
    seedBank(store);
    server = createApp({ ledger: seedLedger(store), store }).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise<void>((r) => server.close(() => (store.close(), r()))));

  const pay = (body: unknown, key?: string) =>
    fetch(`${base}/api/repayments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
      body: JSON.stringify(body)
    });
  const count = async () => (await (await fetch(`${base}/api/repayments`)).json()).length as number;
  const body = { orderId: "ORD-1003", amountCents: 1_000, paidAt: "2026-11-01" };

  it("a client retry after a timeout does not double-charge", async () => {
    const before = await count();
    const first = await pay(body, "retry-1");
    const retry = await pay(body, "retry-1");

    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    expect(retry.status).toBe(201);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    expect(await retry.json()).toEqual(await first.json());
    expect(await count()).toBe(before + 1);
  });

  it("five simultaneous retries record exactly one payment", async () => {
    const before = await count();
    const responses = await Promise.all(Array.from({ length: 5 }, () => pay(body, "burst-1")));
    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(responses.filter((r) => r.headers.get("idempotent-replayed") === "true")).toHaveLength(4);
    expect(await count()).toBe(before + 1);
  });

  it("the same key with different details is a 422 and records nothing", async () => {
    await pay(body, "k");
    const before = await count();
    const res = await pay({ ...body, amountCents: 2_000 }, "k");
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/different request/);
    expect(await count()).toBe(before);
  });

  it("rejects a malformed key with 400", async () => {
    const res = await pay(body, "bad key with spaces");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Idempotency-Key/);
  });

  it("without a key it behaves as before: each request is a payment", async () => {
    const before = await count();
    await pay(body);
    await pay(body);
    expect(await count()).toBe(before + 2);
  });

  it("an overpayment error is not cached: the same key can be reused with a valid amount", async () => {
    const bad = await pay({ ...body, amountCents: 9_999_999 }, "fix-me");
    expect(bad.status).toBe(409);
    const fixed = await pay(body, "fix-me");
    expect(fixed.status).toBe(201);
    expect(fixed.headers.get("idempotent-replayed")).toBeNull();
  });
});

import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../src/app";
import { Ledger } from "../src/ledger";
import { seedBank, seedLedger } from "../src/seed";
import { SqliteStore } from "../src/store";

let server: Server;
let base: string;
let store: SqliteStore;

beforeEach(async () => {
  store = new SqliteStore(":memory:");
  seedBank(store);
  const ledger = seedLedger(store);
  server = createApp({ ledger, store }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => server.close(() => (store.close(), r()))));

const send = (method: string, path: string, body?: unknown, type = "application/json") =>
  fetch(base + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": type },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
  });

describe("orders and repayments", () => {
  it("creates an order with generated id and date", async () => {
    const res = await send("POST", "/api/orders", { customer: "  Acme  ", amountCents: 12_345 });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.order).toMatchObject({ id: "ORD-1004", customer: "Acme", amountCents: 12_345 });
    expect(body.status).toBe("unpaid");
  });

  it("records a repayment against it", async () => {
    const res = await send("POST", "/api/repayments", { orderId: "ORD-1003", amountCents: 50_000 });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ paidCents: 75_000, outstandingCents: 0, status: "paid" });
  });

  it("maps domain errors to 404 and 409", async () => {
    expect((await send("POST", "/api/repayments", { orderId: "NOPE", amountCents: 1 })).status).toBe(404);
    const over = await send("POST", "/api/repayments", { orderId: "ORD-1003", amountCents: 50_001 });
    expect(over.status).toBe(409);
    expect((await over.json()).error).toMatch(/exceeds outstanding/);
    const dup = await send("POST", "/api/orders", { id: "ORD-1001", customer: "X", amountCents: 5 });
    expect(dup.status).toBe(409);
  });
});

describe("validation", () => {
  it.each([
    [{}, /customer/],
    [{ customer: "A", amountCents: 10.5 }, /amountCents/],
    [{ customer: "A", amountCents: -1 }, /amountCents/],
    [{ customer: "A", amountCents: "100" }, /amountCents/],
    [{ customer: "A", amountCents: 1, createdAt: "2026-02-30" }, /createdAt/],
    [{ customer: "A", amountCents: 1, id: "bad id!" }, /id/],
    [{ customer: "A", amountCents: 1, hacker: true }, /Unrecognized/]
  ])("rejects order %j with 400", async (payload, pattern) => {
    const res = await send("POST", "/api/orders", payload);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details.join(" ")).toMatch(pattern);
  });

  it("returns 400 (not 500) for malformed JSON and a missing body", async () => {
    expect((await send("POST", "/api/orders", "{not json")).status).toBe(400);
    expect((await send("POST", "/api/orders", undefined)).status).toBe(400);
  });

  it("returns 413 for an oversized body and 404 for unknown API paths", async () => {
    expect((await send("POST", "/api/orders", { customer: "x".repeat(200_000), amountCents: 1 })).status).toBe(413);
    expect((await fetch(base + "/api/nope")).status).toBe(404);
  });

  it("validates the tolerance query", async () => {
    expect((await fetch(base + "/api/reconcile?toleranceDays=-1")).status).toBe(400);
    expect((await fetch(base + "/api/reconcile?toleranceDays=abc")).status).toBe(400);
    expect((await fetch(base + "/api/reconcile?toleranceDays=0")).status).toBe(200);
  });
});

describe("bank statement and reconcile", () => {
  it("returns the seeded problems", async () => {
    const body = await (await fetch(base + "/api/reconcile")).json();
    expect(body.ok).toBe(false);
    expect(body.amountMismatches).toHaveLength(1);
    expect(body.missingInBank).toEqual(["PAY-2005"]);
  });

  it("imports a CSV and replaces the old statement", async () => {
    const csv = "date,reference,amount\n2026-10-10,PAY-2001,1000.00\n";
    const res = await send("PUT", "/api/bank-statement", csv, "text/csv");
    expect(await res.json()).toEqual({ imported: 1 });
    const lines = await (await fetch(base + "/api/bank-statement")).json();
    expect(lines).toEqual([{ ref: "PAY-2001", amountCents: 100_000, date: "2026-10-10" }]);
  });

  it("the sample CSV reproduces the demo report", async () => {
    const csv = readFileSync(join(__dirname, "..", "samples", "bank-statement.csv"), "utf8");
    await send("PUT", "/api/bank-statement", csv, "text/csv");
    const body = await (await fetch(base + "/api/reconcile")).json();
    expect(body.matches.map((m: { method: string }) => m.method)).toEqual(["ref", "ref", "amount-date"]);
  });

  it("rejects a bad CSV with row-level details and keeps the old statement", async () => {
    const res = await send("PUT", "/api/bank-statement", "date,amount\n2026-01-01,abc\nnope,5\n", "text/csv");
    expect(res.status).toBe(400);
    expect((await res.json()).details).toHaveLength(2);
    expect(await (await fetch(base + "/api/bank-statement")).json()).toHaveLength(5);
  });

  it("an empty ledger and empty statement reconcile cleanly", async () => {
    const s = new SqliteStore(":memory:");
    const srv = createApp({ ledger: new Ledger(s), store: s }).listen(0);
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/reconcile`;
    expect((await (await fetch(url)).json()).ok).toBe(true);
    await new Promise<void>((r) => srv.close(() => r()));
  });
});

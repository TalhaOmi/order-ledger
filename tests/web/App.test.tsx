import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../web/App";
import type { OrderSummary, ReconciliationReport } from "../../src/types";

const summary = (id: string, total: number, paid: number): OrderSummary => ({
  order: { id, customer: id === "ORD-1" ? "Northwind" : "Lakeshore", amountCents: total, createdAt: "2026-10-01" },
  paidCents: paid,
  outstandingCents: total - paid,
  status: paid === 0 ? "unpaid" : paid === total ? "paid" : "partial"
});

const badReport: ReconciliationReport = {
  ok: false,
  toleranceDays: 3,
  matches: [
    { repaymentId: "PAY-1", bankRef: "PAY-1", method: "ref" },
    { repaymentId: "PAY-4", method: "amount-date", dayDifference: 2 }
  ],
  missingInBank: ["PAY-5"],
  missingInLedger: [{ ref: "TXN-9", amountCents: 9_900, date: "2026-11-05" }],
  amountMismatches: [{ ref: "PAY-3", ledgerCents: 60_000, bankCents: 58_000 }],
  orderMismatches: [],
  duplicateBankRefs: [],
  totals: { ledgerCents: 100_000, bankCents: 98_000, differenceCents: 2_000 },
  invariant: { ordersCents: 300_000, repaymentsCents: 100_000, outstandingCents: 200_000, holds: true }
};

type Call = { method: string; url: string; body?: string };
let calls: Call[];
let orders: OrderSummary[];
let nextResponse: { status: number; body: unknown } | null;

beforeEach(() => {
  calls = [];
  orders = [summary("ORD-1", 100_000, 40_000), summary("ORD-2", 50_000, 50_000)];
  nextResponse = null;
  global.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    calls.push({ method, url: u, body: init?.body as string | undefined });
    const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
    if (method !== "GET" && nextResponse) return json(nextResponse.status, nextResponse.body);
    if (u === "/api/orders" && method === "GET") return json(200, orders);
    if (u.startsWith("/api/reconcile")) return json(200, badReport);
    return json(201, {});
  }) as unknown as typeof fetch;
});

describe("App", () => {
  it("shows totals, orders and the reconciliation problems", async () => {
    render(<App />);
    const row = (await screen.findByText("ORD-1")).closest("tr")!;
    expect(within(row).getByText("partial")).toBeInTheDocument();
    expect(within(row).getByText("$600.00")).toBeInTheDocument(); // outstanding
    expect(screen.getByRole("region", { name: "Totals" })).toHaveTextContent("$1,500.00"); // ordered
    expect(screen.getByTestId("recon-banner")).toHaveTextContent("Needs attention");

    const issues = screen.getByRole("list", { name: "Reconciliation issues" });
    expect(issues).toHaveTextContent("PAY-3: ledger $600.00 but bank $580.00");
    expect(issues).toHaveTextContent("PAY-5: recorded in the ledger but not found in the bank");
    expect(issues).toHaveTextContent("TXN-9: bank credit of $99.00 on 2026-11-05");
    expect(screen.getByText(/amount and date \(2 days apart\)/)).toBeInTheDocument();
  });

  it("only offers orders that still owe money in the repayment form", async () => {
    render(<App />);
    await screen.findByText("ORD-1");
    const select = screen.getByLabelText("Order");
    expect(within(select).getAllByRole("option")).toHaveLength(1);
    expect(select).toHaveTextContent("ORD-1");
  });

  it("converts a typed amount to cents without float error and posts it", async () => {
    render(<App />);
    await screen.findByText("ORD-1");
    await userEvent.type(screen.getByLabelText("Repayment amount (CAD)"), "19.99");
    await userEvent.click(screen.getByRole("button", { name: "Add repayment" }));

    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("/api/repayments");
    expect(JSON.parse(post.body!)).toEqual({ orderId: "ORD-1", amountCents: 1999 });
    expect(await screen.findByText("Repayment recorded.")).toBeInTheDocument();
  });

  it("shows the server's message when a repayment is rejected", async () => {
    nextResponse = { status: 409, body: { error: "Repayment 99999 exceeds outstanding 60000 on ORD-1" } };
    render(<App />);
    await screen.findByText("ORD-1");
    await userEvent.type(screen.getByLabelText("Repayment amount (CAD)"), "999.99");
    await userEvent.click(screen.getByRole("button", { name: "Add repayment" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("exceeds outstanding"));
  });

  it("rejects a malformed amount locally, without calling the server", async () => {
    render(<App />);
    await screen.findByText("ORD-1");
    await userEvent.type(screen.getByLabelText("Order amount (CAD)"), "12.345");
    await userEvent.type(screen.getByLabelText("Customer"), "Acme");
    await userEvent.click(screen.getByRole("button", { name: "Add order" }));
    expect(await screen.findByText("Enter an amount like 1250.00")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("uploads a CSV as the bank statement and shows the CSV row errors the server returns", async () => {
    render(<App />);
    await screen.findByText("ORD-1");
    const file = new File(["date,amount\n2026-01-01,5\n"], "statement.csv", { type: "text/csv" });

    nextResponse = { status: 400, body: { error: "Row 2: bad", details: ["Row 2: bad", "Row 3: worse"] } };
    await userEvent.upload(screen.getByLabelText("Bank statement (CSV)"), file);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Row 2: bad · Row 3: worse"));
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.url).toBe("/api/bank-statement");
    expect(put.body).toBe("date,amount\n2026-01-01,5\n");
  });

  it("re-runs the reconciliation with the chosen tolerance", async () => {
    render(<App />);
    await screen.findByText("ORD-1");
    const input = screen.getByLabelText("Date tolerance (days)");
    await userEvent.clear(input);
    await userEvent.type(input, "7");
    await waitFor(() => expect(calls.some((c) => c.url === "/api/reconcile?toleranceDays=7")).toBe(true));
  });

  it("explains a load failure instead of showing a blank page", async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error("Failed to fetch"));
    render(<App />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Failed to fetch"));
  });
});

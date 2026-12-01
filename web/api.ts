import type { BankLine, OrderSummary, ReconciliationReport } from "../src/types";

export class ApiError extends Error {
  constructor(message: string, public readonly details: string[] = []) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const b = (body ?? {}) as { error?: string; details?: string[] };
    throw new ApiError(b.error ?? `Request failed (${res.status})`, b.details ?? []);
  }
  return body as T;
}

const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data)
});

export const api = {
  orders: () => request<OrderSummary[]>("/api/orders"),
  bank: () => request<BankLine[]>("/api/bank-statement"),
  reconcile: (toleranceDays: number) => request<ReconciliationReport>(`/api/reconcile?toleranceDays=${toleranceDays}`),
  addOrder: (data: { customer: string; amountCents: number; createdAt?: string }) => request<OrderSummary>("/api/orders", json("POST", data)),
  addRepayment: (data: { orderId: string; amountCents: number; paidAt?: string }) => request<OrderSummary>("/api/repayments", json("POST", data)),
  importStatement: (csv: string) =>
    request<{ imported: number }>("/api/bank-statement", { method: "PUT", headers: { "Content-Type": "text/csv" }, body: csv })
};

export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsText(file);
  });
}

import { isValidIsoDate, today } from "./dates";
import { LedgerError } from "./errors";
import { MemoryStore, Store } from "./store";
import { Cents, Order, OrderSummary, Repayment } from "./types";

const isPositiveInt = (n: number): boolean => Number.isSafeInteger(n) && n > 0;

/**
 * Domain rules. State lives in memory for fast reads and is written through to the Store
 * (store first, then memory, so a failed write never leaves the two out of step).
 */
export class Ledger {
  private orders = new Map<string, Order>();
  private repayments = new Map<string, Repayment>();

  constructor(private readonly store: Store = new MemoryStore()) {
    for (const o of store.orders()) this.orders.set(o.id, o);
    for (const r of store.repayments()) this.repayments.set(r.id, r);
  }

  nextId(prefix: "ORD" | "PAY"): string {
    const ids = prefix === "ORD" ? this.orders.keys() : this.repayments.keys();
    let max = prefix === "ORD" ? 1000 : 2000;
    for (const id of ids) {
      const m = new RegExp(`^${prefix}-(\\d+)$`).exec(id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `${prefix}-${max + 1}`;
  }

  addOrder(order: Order): Order {
    if (!order.id.trim()) throw new LedgerError("Order id is required");
    if (this.orders.has(order.id)) throw new LedgerError(`Duplicate order id: ${order.id}`, 409);
    if (!isPositiveInt(order.amountCents)) throw new LedgerError("Order amount must be a positive integer number of cents");
    if (!isValidIsoDate(order.createdAt)) throw new LedgerError("Order date must be YYYY-MM-DD");
    const saved = { ...order };
    this.store.insertOrder(saved);
    this.orders.set(saved.id, saved);
    return { ...saved };
  }

  addRepayment(repayment: Repayment): Repayment {
    if (!repayment.id.trim()) throw new LedgerError("Repayment id is required");
    if (this.repayments.has(repayment.id)) throw new LedgerError(`Duplicate repayment id: ${repayment.id}`, 409);
    if (!isPositiveInt(repayment.amountCents)) throw new LedgerError("Repayment amount must be a positive integer number of cents");
    if (!isValidIsoDate(repayment.paidAt)) throw new LedgerError("Repayment date must be YYYY-MM-DD");
    const order = this.orders.get(repayment.orderId);
    if (!order) throw new LedgerError(`Unknown order: ${repayment.orderId}`, 404);
    const outstanding = this.outstandingFor(order.id);
    if (repayment.amountCents > outstanding) {
      throw new LedgerError(`Repayment ${repayment.amountCents} exceeds outstanding ${outstanding} on ${order.id}`, 409);
    }
    const saved = { ...repayment };
    this.store.insertRepayment(saved);
    this.repayments.set(saved.id, saved);
    return { ...saved };
  }

  getOrders(): Order[] {
    return [...this.orders.values()].map((o) => ({ ...o }));
  }

  getRepayments(): Repayment[] {
    return [...this.repayments.values()].map((r) => ({ ...r }));
  }

  paidFor(orderId: string): Cents {
    let sum = 0;
    for (const r of this.repayments.values()) if (r.orderId === orderId) sum += r.amountCents;
    return sum;
  }

  outstandingFor(orderId: string): Cents {
    const order = this.orders.get(orderId);
    if (!order) throw new LedgerError(`Unknown order: ${orderId}`, 404);
    return order.amountCents - this.paidFor(orderId);
  }

  summary(orderId: string): OrderSummary {
    const order = this.orders.get(orderId);
    if (!order) throw new LedgerError(`Unknown order: ${orderId}`, 404);
    const paidCents = this.paidFor(orderId);
    const outstandingCents = order.amountCents - paidCents;
    const status = outstandingCents === 0 ? "paid" : paidCents === 0 ? "unpaid" : "partial";
    return { order: { ...order }, paidCents, outstandingCents, status };
  }

  summaries(): OrderSummary[] {
    return [...this.orders.keys()].map((id) => this.summary(id));
  }

  totalOrdersCents(): Cents {
    let s = 0;
    for (const o of this.orders.values()) s += o.amountCents;
    return s;
  }

  totalRepaymentsCents(): Cents {
    let s = 0;
    for (const r of this.repayments.values()) s += r.amountCents;
    return s;
  }

  /** Convenience used by the API: fill defaults, then add. */
  createOrder(input: { id?: string; customer: string; amountCents: number; createdAt?: string }): Order {
    return this.addOrder({
      id: input.id ?? this.nextId("ORD"),
      customer: input.customer,
      amountCents: input.amountCents,
      createdAt: input.createdAt ?? today()
    });
  }

  createRepayment(input: { id?: string; orderId: string; amountCents: number; paidAt?: string }): Repayment {
    return this.addRepayment({
      id: input.id ?? this.nextId("PAY"),
      orderId: input.orderId,
      amountCents: input.amountCents,
      paidAt: input.paidAt ?? today()
    });
  }
}

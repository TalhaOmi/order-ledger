import { isValidIsoDate, today } from "./dates";
import { LedgerError } from "./errors";
import { MemoryStore, Store } from "./store";
import { Cents, Order, OrderSummary, Repayment } from "./types";

const ID_SEQ = { ORD: /^ORD-(\d+)$/, PAY: /^PAY-(\d+)$/ };

const isPositiveInt = (n: number): boolean => Number.isSafeInteger(n) && n > 0;

/**
 * Domain rules. State lives in memory for fast reads and is written through to the Store
 * (store first, then memory, so a failed write never leaves the two out of step).
 */
export class Ledger {
  private orders = new Map<string, Order>();
  private repayments = new Map<string, Repayment>();
  /** Running figures so each write is O(1) instead of rescanning every repayment. Rebuilt by reload(). */
  private paid = new Map<string, Cents>();
  private seq = { ORD: 1000, PAY: 2000 };

  constructor(private readonly store: Store = new MemoryStore()) {
    this.reload();
  }

  /** Re-reads everything from the store. Used to recover if a surrounding transaction rolled back. */
  reload(): void {
    this.orders.clear();
    this.repayments.clear();
    this.paid.clear();
    this.seq = { ORD: 1000, PAY: 2000 };
    for (const o of this.store.orders()) this.trackOrder(o);
    for (const r of this.store.repayments()) this.trackRepayment(r);
  }

  private trackOrder(o: Order): void {
    this.orders.set(o.id, o);
    const m = ID_SEQ.ORD.exec(o.id);
    if (m) this.seq.ORD = Math.max(this.seq.ORD, Number(m[1]));
  }

  private trackRepayment(r: Repayment): void {
    this.repayments.set(r.id, r);
    this.paid.set(r.orderId, (this.paid.get(r.orderId) ?? 0) + r.amountCents);
    const m = ID_SEQ.PAY.exec(r.id);
    if (m) this.seq.PAY = Math.max(this.seq.PAY, Number(m[1]));
  }

  nextId(prefix: "ORD" | "PAY"): string {
    return `${prefix}-${this.seq[prefix] + 1}`;
  }

  addOrder(order: Order): Order {
    if (!order.id.trim()) throw new LedgerError("Order id is required");
    if (this.orders.has(order.id)) throw new LedgerError(`Duplicate order id: ${order.id}`, 409);
    if (!isPositiveInt(order.amountCents)) throw new LedgerError("Order amount must be a positive integer number of cents");
    if (!isValidIsoDate(order.createdAt)) throw new LedgerError("Order date must be YYYY-MM-DD");
    const saved = { ...order };
    this.store.insertOrder(saved);
    this.trackOrder(saved);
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
    this.trackRepayment(saved);
    return { ...saved };
  }

  getOrders(): Order[] {
    return [...this.orders.values()].map((o) => ({ ...o }));
  }

  getRepayments(): Repayment[] {
    return [...this.repayments.values()].map((r) => ({ ...r }));
  }

  paidFor(orderId: string): Cents {
    return this.paid.get(orderId) ?? 0;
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
    // One pass over repayments instead of one pass per order (which grows with orders x repayments).
    const paid = new Map<string, Cents>();
    for (const r of this.repayments.values()) paid.set(r.orderId, (paid.get(r.orderId) ?? 0) + r.amountCents);
    return [...this.orders.values()].map((order) => {
      const paidCents = paid.get(order.id) ?? 0;
      const outstandingCents = order.amountCents - paidCents;
      const status = outstandingCents === 0 ? "paid" : paidCents === 0 ? "unpaid" : "partial";
      return { order: { ...order }, paidCents, outstandingCents, status };
    });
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

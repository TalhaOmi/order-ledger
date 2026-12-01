import { FormEvent, useCallback, useEffect, useState } from "react";
import { formatCents, parseMoneyToCents } from "../src/money";
import type { OrderSummary, ReconciliationReport } from "../src/types";
import { api, ApiError, readFileText } from "./api";

const errorText = (e: unknown) =>
  e instanceof ApiError ? [e.message, ...e.details.filter((d) => d !== e.message)].join(" · ") : (e as Error).message;

export function App() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [report, setReport] = useState<ReconciliationReport | null>(null);
  const [tolerance, setTolerance] = useState(3);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (days: number) => {
    const [o, r] = await Promise.all([api.orders(), api.reconcile(days)]);
    setOrders(o);
    setReport(r);
  }, []);

  useEffect(() => {
    refresh(tolerance)
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh, tolerance]);

  /** Run an action, then reload. Shows the server's message if it fails. */
  async function act(fn: () => Promise<unknown>, success?: string): Promise<boolean> {
    setError("");
    setNotice("");
    try {
      await fn();
      await refresh(tolerance);
      if (success) setNotice(success);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }

  const ordered = orders.reduce((s, o) => s + o.order.amountCents, 0);
  const collected = orders.reduce((s, o) => s + o.paidCents, 0);

  return (
    <main>
      <h1>Order Ledger</h1>
      <p className="sub">Orders, repayments and a reconciliation check against your bank statement.</p>

      <div role="alert" aria-live="polite">
        {error && <p className="msg err">{error}</p>}
      </div>
      <div role="status" aria-live="polite">
        {notice && <p className="msg ok">{notice}</p>}
      </div>

      <section className="cards" aria-label="Totals">
        <Card label="Ordered" value={formatCents(ordered)} />
        <Card label="Collected" value={formatCents(collected)} />
        <Card label="Outstanding" value={formatCents(ordered - collected)} />
      </section>

      {loading ? <p>Loading…</p> : <OrdersTable orders={orders} />}

      <div className="grid">
        <NewOrderForm onSubmit={(d) => act(() => api.addOrder(d), "Order added.")} />
        <RepaymentForm orders={orders} onSubmit={(d) => act(() => api.addRepayment(d), "Repayment recorded.")} />
      </div>

      <ReconciliationPanel
        report={report}
        tolerance={tolerance}
        onTolerance={setTolerance}
        onImport={async (file) => {
          let text: string;
          try {
            text = await readFileText(file);
          } catch (e) {
            setError(errorText(e));
            return;
          }
          await act(async () => {
            const { imported } = await api.importStatement(text);
            setNotice(`Imported ${imported} bank line${imported === 1 ? "" : "s"}.`);
          });
        }}
      />
    </main>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="card">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function OrdersTable({ orders }: { orders: OrderSummary[] }) {
  return (
    <section>
      <h2>Orders</h2>
      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th className="num">Total</th>
            <th className="num">Paid</th>
            <th className="num">Outstanding</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {orders.length === 0 && (
            <tr>
              <td colSpan={6}>No orders yet. Add one below.</td>
            </tr>
          )}
          {orders.map(({ order, paidCents, outstandingCents, status }) => (
            <tr key={order.id}>
              <td>{order.id}</td>
              <td>{order.customer}</td>
              <td className="num">{formatCents(order.amountCents)}</td>
              <td className="num">{formatCents(paidCents)}</td>
              <td className="num">{formatCents(outstandingCents)}</td>
              <td>
                <span className={`badge ${status}`}>{status}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function NewOrderForm({ onSubmit }: { onSubmit: (d: { customer: string; amountCents: number }) => Promise<boolean> }) {
  const [customer, setCustomer] = useState("");
  const [amount, setAmount] = useState("");
  const [localError, setLocalError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amountCents = parseMoneyToCents(amount);
    if (amountCents === null || amountCents <= 0) return setLocalError("Enter an amount like 1250.00");
    setLocalError("");
    if (await onSubmit({ customer, amountCents })) {
      setCustomer("");
      setAmount("");
    }
  }

  return (
    <form onSubmit={submit} aria-label="New order">
      <h2>New order</h2>
      <label>
        Customer
        <input value={customer} onChange={(e) => setCustomer(e.target.value)} required maxLength={120} />
      </label>
      <label>
        Order amount (CAD)
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      {localError && <p className="msg err">{localError}</p>}
      <button type="submit">Add order</button>
    </form>
  );
}

function RepaymentForm({
  orders,
  onSubmit
}: {
  orders: OrderSummary[];
  onSubmit: (d: { orderId: string; amountCents: number }) => Promise<boolean>;
}) {
  const open = orders.filter((o) => o.outstandingCents > 0);
  const [orderId, setOrderId] = useState("");
  const [amount, setAmount] = useState("");
  const [localError, setLocalError] = useState("");
  const selected = open.find((o) => o.order.id === orderId) ?? open[0];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const amountCents = parseMoneyToCents(amount);
    if (amountCents === null || amountCents <= 0) return setLocalError("Enter an amount like 250.00");
    setLocalError("");
    if (await onSubmit({ orderId: selected.order.id, amountCents })) setAmount("");
  }

  return (
    <form onSubmit={submit} aria-label="Record repayment">
      <h2>Record a repayment</h2>
      <label>
        Order
        <select value={selected?.order.id ?? ""} onChange={(e) => setOrderId(e.target.value)} disabled={open.length === 0}>
          {open.map(({ order, outstandingCents }) => (
            <option key={order.id} value={order.id}>
              {order.id} · {formatCents(outstandingCents)} outstanding
            </option>
          ))}
        </select>
      </label>
      <label>
        Repayment amount (CAD)
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      {localError && <p className="msg err">{localError}</p>}
      <button type="submit" disabled={open.length === 0}>
        Add repayment
      </button>
    </form>
  );
}

function ReconciliationPanel({
  report,
  tolerance,
  onTolerance,
  onImport
}: {
  report: ReconciliationReport | null;
  tolerance: number;
  onTolerance: (n: number) => void;
  onImport: (file: File) => void;
}) {
  return (
    <section>
      <h2>Reconciliation</h2>
      <div className="toolbar">
        <label>
          Bank statement (CSV)
          <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && onImport(e.target.files[0])} />
        </label>
        <label>
          Date tolerance (days)
          <input
            type="number"
            min={0}
            max={30}
            value={tolerance}
            onChange={(e) => onTolerance(Math.min(30, Math.max(0, Math.trunc(Number(e.target.value) || 0))))}
          />
        </label>
      </div>
      <p className="hint">Columns: date (YYYY-MM-DD), amount; optional reference and order. Credits only.</p>

      {report && (
        <>
          <div className={`banner ${report.ok ? "ok" : "bad"}`} data-testid="recon-banner">
            {report.ok ? (
              <strong>Reconciled: ledger and bank statement agree.</strong>
            ) : (
              <strong>Needs attention: ledger is {formatCents(report.totals.differenceCents)} versus the bank.</strong>
            )}
            <span>
              {" "}
              Ledger {formatCents(report.totals.ledgerCents)} · Bank {formatCents(report.totals.bankCents)}
            </span>
          </div>

          {!report.invariant.holds && <p className="msg err">Internal check failed: orders minus repayments does not equal outstanding.</p>}

          <Issues report={report} />

          {report.matches.length > 0 && (
            <details open>
              <summary>Matched ({report.matches.length})</summary>
              <ul>
                {report.matches.map((m) => (
                  <li key={m.repaymentId}>
                    {m.repaymentId}{" "}
                    {m.method === "ref" ? (
                      <span className="badge paid">same reference</span>
                    ) : (
                      <span className="badge partial">
                        amount and date{m.dayDifference ? ` (${m.dayDifference} day${m.dayDifference === 1 ? "" : "s"} apart)` : ""}: please confirm
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function Issues({ report }: { report: ReconciliationReport }) {
  const rows: string[] = [
    ...report.amountMismatches.map((m) => `${m.ref}: ledger ${formatCents(m.ledgerCents)} but bank ${formatCents(m.bankCents)}`),
    ...report.orderMismatches.map((r) => `${r}: bank line names a different order`),
    ...report.duplicateBankRefs.map((r) => `${r}: appears more than once in the bank statement`),
    ...report.missingInBank.map((r) => `${r}: recorded in the ledger but not found in the bank`),
    ...report.missingInLedger.map(
      (b) => `${b.ref ?? "(no reference)"}: bank credit of ${formatCents(b.amountCents)} on ${b.date} has no ledger repayment`
    )
  ];
  if (rows.length === 0) return null;
  return (
    <ul className="issues" aria-label="Reconciliation issues">
      {rows.map((r) => (
        <li key={r}>{r}</li>
      ))}
    </ul>
  );
}

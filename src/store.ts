import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BankLine, Order, Repayment } from "./types";

/** Persistence port. The Ledger owns the rules; a Store only saves and loads. */
export interface Store {
  orders(): Order[];
  repayments(): Repayment[];
  insertOrder(order: Order): void;
  insertRepayment(repayment: Repayment): void;
  bankLines(): BankLine[];
  replaceBankLines(lines: BankLine[]): void;
  close(): void;
}

export class MemoryStore implements Store {
  private o: Order[] = [];
  private r: Repayment[] = [];
  private b: BankLine[] = [];
  orders = () => this.o.map((x) => ({ ...x }));
  repayments = () => this.r.map((x) => ({ ...x }));
  insertOrder = (order: Order) => void this.o.push({ ...order });
  insertRepayment = (repayment: Repayment) => void this.r.push({ ...repayment });
  bankLines = () => this.b.map((x) => ({ ...x }));
  replaceBankLines = (lines: BankLine[]) => void (this.b = lines.map((x) => ({ ...x })));
  close = () => {};
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id           TEXT PRIMARY KEY,
  customer     TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  created_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS repayments (
  id           TEXT PRIMARY KEY,
  order_id     TEXT NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repayments_order ON repayments(order_id);
CREATE TABLE IF NOT EXISTS bank_lines (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  ref          TEXT,
  order_id     TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  date         TEXT NOT NULL
);
`;

type Row = Record<string, string | number | null>;

/** SQLite via Node's built-in node:sqlite (Node >= 22.13). No native build step. */
export class SqliteStore implements Store {
  private db: DatabaseSync;

  constructor(path: string = ":memory:") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  orders(): Order[] {
    const rows = this.db.prepare("SELECT id, customer, amount_cents, created_at FROM orders ORDER BY rowid").all() as Row[];
    return rows.map((r) => ({
      id: r.id as string,
      customer: r.customer as string,
      amountCents: r.amount_cents as number,
      createdAt: r.created_at as string
    }));
  }

  repayments(): Repayment[] {
    const rows = this.db.prepare("SELECT id, order_id, amount_cents, paid_at FROM repayments ORDER BY rowid").all() as Row[];
    return rows.map((r) => ({
      id: r.id as string,
      orderId: r.order_id as string,
      amountCents: r.amount_cents as number,
      paidAt: r.paid_at as string
    }));
  }

  insertOrder(o: Order): void {
    this.db.prepare("INSERT INTO orders (id, customer, amount_cents, created_at) VALUES (?, ?, ?, ?)").run(o.id, o.customer, o.amountCents, o.createdAt);
  }

  insertRepayment(r: Repayment): void {
    this.db.prepare("INSERT INTO repayments (id, order_id, amount_cents, paid_at) VALUES (?, ?, ?, ?)").run(r.id, r.orderId, r.amountCents, r.paidAt);
  }

  bankLines(): BankLine[] {
    const rows = this.db.prepare("SELECT ref, order_id, amount_cents, date FROM bank_lines ORDER BY seq").all() as Row[];
    return rows.map((r) => {
      const line: BankLine = { amountCents: r.amount_cents as number, date: r.date as string };
      if (r.ref) line.ref = r.ref as string;
      if (r.order_id) line.orderId = r.order_id as string;
      return line;
    });
  }

  /** Atomic: either the whole new statement replaces the old one, or nothing changes. */
  replaceBankLines(lines: BankLine[]): void {
    this.db.exec("BEGIN");
    try {
      this.db.exec("DELETE FROM bank_lines");
      const ins = this.db.prepare("INSERT INTO bank_lines (ref, order_id, amount_cents, date) VALUES (?, ?, ?, ?)");
      for (const l of lines) ins.run(l.ref ?? null, l.orderId ?? null, l.amountCents, l.date);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }
}

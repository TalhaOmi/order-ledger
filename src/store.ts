import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BankLine, IdempotencyRecord, Order, Repayment } from "./types";

/** How long a key is remembered. After this a reused key is treated as a new request. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/** Persistence port. The Ledger owns the rules; a Store only saves and loads. */
export interface Store {
  orders(): Order[];
  repayments(): Repayment[];
  insertOrder(order: Order): void;
  insertRepayment(repayment: Repayment): void;
  bankLines(): BankLine[];
  replaceBankLines(lines: BankLine[]): void;
  /** Runs `fn` atomically: everything it writes is kept, or none of it if it throws. */
  transaction<T>(fn: () => T): T;
  getIdempotency(key: string, now?: number): IdempotencyRecord | undefined;
  saveIdempotency(record: IdempotencyRecord): void;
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
  private keys = new Map<string, IdempotencyRecord>();

  /** Test double: snapshots state and restores it if `fn` throws. */
  transaction<T>(fn: () => T): T {
    const snap = { o: this.o.map((x) => ({ ...x })), r: this.r.map((x) => ({ ...x })), b: this.b, k: new Map(this.keys) };
    try {
      return fn();
    } catch (e) {
      this.o = snap.o;
      this.r = snap.r;
      this.b = snap.b;
      this.keys = snap.k;
      throw e;
    }
  }

  getIdempotency(key: string, now = Date.now()): IdempotencyRecord | undefined {
    const rec = this.keys.get(key);
    return rec && now - rec.createdAt < IDEMPOTENCY_TTL_MS ? { ...rec } : undefined;
  }

  saveIdempotency(record: IdempotencyRecord): void {
    for (const [k, v] of this.keys) if (record.createdAt - v.createdAt >= IDEMPOTENCY_TTL_MS) this.keys.delete(k);
    if (this.keys.has(record.key)) throw new Error("Duplicate idempotency key");
    this.keys.set(record.key, { ...record });
  }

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
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key          TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  status       INTEGER NOT NULL,
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);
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

  private depth = 0;

  /** Nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec("BEGIN");
    this.depth++;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }

  /** Atomic: either the whole new statement replaces the old one, or nothing changes. */
  replaceBankLines(lines: BankLine[]): void {
    this.transaction(() => {
      this.db.exec("DELETE FROM bank_lines");
      const ins = this.db.prepare("INSERT INTO bank_lines (ref, order_id, amount_cents, date) VALUES (?, ?, ?, ?)");
      for (const l of lines) ins.run(l.ref ?? null, l.orderId ?? null, l.amountCents, l.date);
    });
  }

  getIdempotency(key: string, now: number = Date.now()): IdempotencyRecord | undefined {
    const row = this.db
      .prepare("SELECT key, request_hash, status, body, created_at FROM idempotency_keys WHERE key = ? AND created_at > ?")
      .get(key, now - IDEMPOTENCY_TTL_MS) as Row | undefined;
    if (!row) return undefined;
    return {
      key: row.key as string,
      requestHash: row.request_hash as string,
      status: row.status as number,
      body: row.body as string,
      createdAt: row.created_at as number
    };
  }

  /** Also forgets keys older than the TTL, so the table cannot grow without bound. */
  saveIdempotency(r: IdempotencyRecord): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM idempotency_keys WHERE created_at <= ?").run(r.createdAt - IDEMPOTENCY_TTL_MS);
      this.db
        .prepare("INSERT INTO idempotency_keys (key, request_hash, status, body, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(r.key, r.requestHash, r.status, r.body, r.createdAt);
    });
  }

  close(): void {
    this.db.close();
  }
}

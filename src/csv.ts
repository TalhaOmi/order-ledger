import { isValidIsoDate } from "./dates";
import { ValidationError } from "./errors";
import { parseMoneyToCents } from "./money";
import { BankLine } from "./types";

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^﻿/, "");

  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (inQuotes) throw new ValidationError(["CSV has an unterminated quoted field"]);
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

const ALIASES: Record<"ref" | "orderId" | "amount" | "date", string[]> = {
  ref: ["ref", "reference", "transactionid", "transaction", "id"],
  orderId: ["order", "orderid", "orderno", "ordernumber"],
  amount: ["amount", "credit", "amountcad", "deposit"],
  date: ["date", "posted", "postingdate", "transactiondate", "paidat"]
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Parse a bank statement CSV of incoming payments.
 * Required columns: amount, date (YYYY-MM-DD). Optional: ref, order.
 * Collects every row problem and throws one ValidationError listing them.
 */
/** Bank files are untrusted. References and order ids come back out through the API and MCP tools, so they must be plain identifiers, never sentences. */
export const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,63}$/;
export const MAX_BANK_ROWS = 10_000;

export function parseBankCsv(text: string): BankLine[] {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new ValidationError(["CSV is empty"]);
  if (rows.length - 1 > MAX_BANK_ROWS) throw new ValidationError([`CSV has ${rows.length - 1} rows; the limit is ${MAX_BANK_ROWS}`]);
  const header = rows[0]!.map(norm);
  const col = (k: keyof typeof ALIASES) => header.findIndex((h) => ALIASES[k].includes(h));
  const [iRef, iOrder, iAmount, iDate] = [col("ref"), col("orderId"), col("amount"), col("date")];

  const missing = [iAmount < 0 && "amount", iDate < 0 && "date"].filter(Boolean);
  if (missing.length) throw new ValidationError([`CSV header is missing required column(s): ${missing.join(", ")}`]);

  const errors: string[] = [];
  const lines: BankLine[] = [];
  rows.slice(1).forEach((r, idx) => {
    const n = idx + 2; // 1-based, header is row 1
    const amountCents = parseMoneyToCents(r[iAmount] ?? "");
    const date = (r[iDate] ?? "").trim();
    if (amountCents === null || amountCents <= 0) {
      errors.push(`Row ${n}: amount "${r[iAmount] ?? ""}" is not a positive amount with at most 2 decimals (credits only)`);
      return;
    }
    if (!isValidIsoDate(date)) {
      errors.push(`Row ${n}: date "${date}" must be a real date in YYYY-MM-DD format`);
      return;
    }
    const ref = iRef >= 0 ? (r[iRef] ?? "").trim() : "";
    const orderId = iOrder >= 0 ? (r[iOrder] ?? "").trim() : "";
    for (const [label, v] of [["reference", ref], ["order", orderId]] as const) {
      if (v && !SAFE_IDENTIFIER.test(v)) {
        errors.push(`Row ${n}: ${label} must be a short identifier (letters, digits, . _ : / # -, up to 64 characters)`);
        return;
      }
    }
    const line: BankLine = { amountCents, date };
    if (ref) line.ref = ref;
    if (orderId) line.orderId = orderId;
    lines.push(line);
  });
  if (errors.length) throw new ValidationError(errors);
  return lines;
}

/**
 * Parse a human money string ("1,234.50", "$12", "12.5") to integer cents without floats.
 * Returns null if it is not a valid non-negative amount with at most 2 decimals.
 */
export function parseMoneyToCents(input: string): number | null {
  const s = input.trim().replace(/^\$/, "").trim();
  // Digits, optionally grouped in thousands ("1,234,567"), then up to 2 decimals.
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const dollars = Number(m[1]!.replace(/,/g, ""));
  const cents = Number((m[2] ?? "").padEnd(2, "0") || "0");
  const total = dollars * 100 + cents;
  return Number.isSafeInteger(total) ? total : null;
}

export function formatCents(cents: number, currency = "CAD"): string {
  return (cents / 100).toLocaleString("en-CA", { style: "currency", currency });
}

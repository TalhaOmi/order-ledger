const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(s: string): boolean {
  const m = ISO.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Whole days between two valid ISO dates (absolute value). */
export function dayDiff(a: string, b: string): number {
  const t = (s: string) => {
    const m = ISO.exec(s)!;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  return Math.round(Math.abs(t(a) - t(b)) / 86_400_000);
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

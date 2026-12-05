import { dayDiff } from "./dates";
import { Ledger } from "./ledger";
import { BankLine, Match, ReconciliationReport } from "./types";

export interface ReconcileOptions {
  /** Max days between a ledger payment date and a bank date for an amount-based match. */
  toleranceDays?: number;
}

/**
 * Two passes, then an invariant check.
 *  1. Reference pass: a ledger repayment id equal to a bank reference is a match on that pair;
 *     differing amount or order is reported as a mismatch, not silently re-matched.
 *  2. Amount/date pass: leftover repayments are paired with leftover bank credits of the same
 *     amount (and same order, if the bank line names one) within `toleranceDays`.
 *     Pairs are accepted closest-date first, one-to-one, so the result is deterministic.
 *  3. Invariant: sum(orders) - sum(repayments) === sum(per-order outstanding).
 * Anything left over is an exception. Amount/date matches are reported but do not fail the check.
 */
export function reconcile(ledger: Ledger, bankLines: BankLine[], opts: ReconcileOptions = {}): ReconciliationReport {
  const toleranceDays = opts.toleranceDays ?? 3;
  const repayments = ledger.getRepayments();

  // ---- pass 1: references ------------------------------------------------
  const byRef = new Map<string, number>(); // ref -> index of first bank line carrying it
  const duplicateBankRefs = new Set<string>();
  bankLines.forEach((l, i) => {
    if (!l.ref) return;
    if (byRef.has(l.ref)) duplicateBankRefs.add(l.ref);
    else byRef.set(l.ref, i);
  });

  const ledgerIds = new Set(repayments.map((r) => r.id));
  /** A bank line quoting an existing repayment id belongs to that repayment (pass 1), never to another. */
  const claimed = (b: BankLine) => b.ref !== undefined && ledgerIds.has(b.ref);

  const usedBank = new Set<number>();
  const usedRepayment = new Set<string>();
  const matches: Match[] = [];
  const amountMismatches: ReconciliationReport["amountMismatches"] = [];
  const orderMismatches: string[] = [];

  for (const r of repayments) {
    const i = byRef.get(r.id);
    if (i === undefined) continue;
    const b = bankLines[i]!;
    usedBank.add(i);
    usedRepayment.add(r.id);
    if (b.orderId !== undefined && b.orderId !== r.orderId) orderMismatches.push(r.id);
    else if (b.amountCents !== r.amountCents) amountMismatches.push({ ref: r.id, ledgerCents: r.amountCents, bankCents: b.amountCents });
    else matches.push({ repaymentId: r.id, bankRef: b.ref, method: "ref" });
  }

  // ---- pass 2: amount + date ---------------------------------------------
  const candidates: { repayment: number; bank: number; diff: number }[] = [];
  // Only bank lines with the same amount can match, so index them once instead of scanning all of them per repayment.
  const bankByAmount = new Map<number, number[]>();
  bankLines.forEach((b, bi) => {
    if (usedBank.has(bi) || claimed(b)) return;
    const bucket = bankByAmount.get(b.amountCents);
    if (bucket) bucket.push(bi);
    else bankByAmount.set(b.amountCents, [bi]);
  });
  repayments.forEach((r, ri) => {
    if (usedRepayment.has(r.id)) return;
    for (const bi of bankByAmount.get(r.amountCents) ?? []) {
      const b = bankLines[bi]!;
      if (b.orderId !== undefined && b.orderId !== r.orderId) continue;
      const diff = dayDiff(r.paidAt, b.date);
      if (diff <= toleranceDays) candidates.push({ repayment: ri, bank: bi, diff });
    }
  });
  candidates.sort((a, b) => a.diff - b.diff || a.repayment - b.repayment || a.bank - b.bank);
  for (const c of candidates) {
    const r = repayments[c.repayment]!;
    if (usedRepayment.has(r.id) || usedBank.has(c.bank)) continue;
    usedRepayment.add(r.id);
    usedBank.add(c.bank);
    matches.push({ repaymentId: r.id, bankRef: bankLines[c.bank]!.ref, method: "amount-date", dayDifference: c.diff });
  }

  // ---- leftovers ---------------------------------------------------------
  const missingInBank = repayments.filter((r) => !usedRepayment.has(r.id)).map((r) => r.id);
  // Repeats of a claimed reference are reported via duplicateBankRefs, not as unknown credits.
  const missingInLedger = bankLines.filter((b, i) => !usedBank.has(i) && !claimed(b));

  // ---- totals and invariant ----------------------------------------------
  const ledgerCents = ledger.totalRepaymentsCents();
  const bankCents = bankLines.reduce((s, l) => s + l.amountCents, 0);
  const ordersCents = ledger.totalOrdersCents();
  const outstandingCents = ledger.summaries().reduce((s, x) => s + x.outstandingCents, 0);
  const holds = ordersCents - ledgerCents === outstandingCents;

  const ok =
    holds &&
    duplicateBankRefs.size === 0 &&
    missingInBank.length === 0 &&
    missingInLedger.length === 0 &&
    amountMismatches.length === 0 &&
    orderMismatches.length === 0;

  return {
    ok,
    toleranceDays,
    matches,
    missingInBank,
    missingInLedger,
    amountMismatches,
    orderMismatches,
    duplicateBankRefs: [...duplicateBankRefs],
    totals: { ledgerCents, bankCents, differenceCents: ledgerCents - bankCents },
    invariant: { ordersCents, repaymentsCents: ledgerCents, outstandingCents, holds }
  };
}

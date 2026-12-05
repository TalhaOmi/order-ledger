import { reconcile } from "../src/reconcile";
import { buildDataset } from "./dataset";

export interface EvalResult {
  seed: number;
  repayments: number;
  refMatches: { correct: number; total: number };
  amountDateMatches: { correct: number; total: number };
  ambiguous: { correct: number; total: number };
  /** a match claimed for a payment the bank never received */
  falseMatchesOnMissing: number;
  missingFlagged: { found: number; total: number };
  unknownCreditsFlagged: { found: number; total: number };
  /** reference matches must never be labelled as guesses and vice versa */
  methodLabelErrors: number;
}

/** Scores reconcile() against a dataset whose correct answer is known. */
export function runEval(seed: number, n: number, matcher: typeof reconcile = reconcile): EvalResult {
  const d = buildDataset(seed, n);
  const report = matcher(d.ledger, d.bank);
  const matchOf = new Map(report.matches.map((m) => [m.repaymentId, m]));
  const bankIndexOfMatch = (repaymentId: string) => matchOf.get(repaymentId);

  const res: EvalResult = {
    seed,
    repayments: d.truth.size,
    refMatches: { correct: 0, total: 0 },
    amountDateMatches: { correct: 0, total: 0 },
    ambiguous: { correct: 0, total: 0 },
    falseMatchesOnMissing: 0,
    missingFlagged: { found: 0, total: 0 },
    unknownCreditsFlagged: { found: 0, total: d.unknownCredits },
    methodLabelErrors: 0
  };
  const missing = new Set(report.missingInBank);

  for (const [id, kind] of d.truth) {
    const m = bankIndexOfMatch(id);
    const trueLine = d.trueBank.get(id);
    const rightLine = (mm: NonNullable<typeof m>) => {
      const line = d.bank[trueLine!]!;
      const rp = d.ledger.getRepayments().find((r) => r.id === id)!;
      return mm.bankRef === line.ref && rp.amountCents === line.amountCents;
    };
    if (kind === "ref") {
      res.refMatches.total++;
      if (m && rightLine(m)) res.refMatches.correct++;
      if (m && m.method !== "ref") res.methodLabelErrors++;
    } else if (kind === "amount-date") {
      res.amountDateMatches.total++;
      if (m && rightLine(m)) res.amountDateMatches.correct++;
      if (m && m.method !== "amount-date") res.methodLabelErrors++;
    } else if (kind === "ambiguous") {
      res.ambiguous.total++;
      // correct only if paired with the bank line that truly belongs to it (same date, since these have no references)
      const line = d.bank[trueLine!]!;
      const rp = d.ledger.getRepayments().find((r) => r.id === id)!;
      if (m && m.method === "amount-date" && m.dayDifference === 0 && rp.paidAt === line.date) res.ambiguous.correct++;
    } else {
      res.missingFlagged.total++;
      if (missing.has(id)) res.missingFlagged.found++;
      if (m) res.falseMatchesOnMissing++;
    }
  }
  const unmatchedBank = report.missingInLedger.length;
  res.unknownCreditsFlagged.found = Math.min(unmatchedBank, d.unknownCredits);
  return res;
}

const pct = (x: { correct?: number; found?: number; total: number }) => {
  const v = (x.correct ?? x.found ?? 0) / (x.total || 1);
  return `${(v * 100).toFixed(1)}% (${x.correct ?? x.found}/${x.total})`;
};

if (process.argv[1] && /reconcile-eval\.[tj]s$/.test(process.argv[1])) {
  const seeds = [1, 2, 3, 4, 5];
  const n = Number(process.env.EVAL_N ?? 400);
  let fail = false;
  for (const s of seeds) {
    const r = runEval(s, n);
    console.log(`seed ${s}: ${r.repayments} repayments`);
    console.log(`  reference matches    ${pct(r.refMatches)}`);
    console.log(`  amount+date matches  ${pct(r.amountDateMatches)}`);
    console.log(`  ambiguous (same $)   ${pct(r.ambiguous)}`);
    console.log(`  missing flagged      ${pct(r.missingFlagged)}   false matches on missing: ${r.falseMatchesOnMissing}`);
    console.log(`  unknown credits      ${pct(r.unknownCreditsFlagged)}   method label errors: ${r.methodLabelErrors}`);
    if (r.refMatches.correct !== r.refMatches.total || r.falseMatchesOnMissing || r.methodLabelErrors) fail = true;
  }
  if (fail) {
    console.error("EVAL FAILED: reference matches must be exact, nothing may be matched to a missing payment, labels must be right.");
    process.exit(1);
  }
}

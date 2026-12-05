import { runEval } from "../evals/reconcile-eval";
import { buildDataset } from "../evals/dataset";
import { reconcile } from "../src/reconcile";

describe("reconciliation eval (known-answer data)", () => {
  it.each([1, 2, 3, 4, 5])("seed %i: exact on references, nothing matched to a missing payment, labels right", (seed) => {
    const r = runEval(seed, 400);
    expect(r.refMatches.correct).toBe(r.refMatches.total);
    expect(r.amountDateMatches.correct).toBe(r.amountDateMatches.total);
    expect(r.ambiguous.correct).toBe(r.ambiguous.total);
    expect(r.missingFlagged.found).toBe(r.missingFlagged.total);
    expect(r.falseMatchesOnMissing).toBe(0);
    expect(r.methodLabelErrors).toBe(0);
    expect(r.unknownCreditsFlagged.found).toBe(r.unknownCreditsFlagged.total);
  });

  it("the dataset is deterministic", () => {
    const a = buildDataset(9, 100);
    const b = buildDataset(9, 100);
    expect(a.bank).toEqual(b.bank);
  });

  it("has teeth: a matcher that ignores references is caught", () => {
    const broken: typeof reconcile = (ledger, bank, opts) => reconcile(ledger, bank.map((l) => ({ ...l, ref: undefined })), opts);
    const r = runEval(1, 400, broken);
    expect(r.methodLabelErrors).toBeGreaterThan(0);
  });

  it("has teeth: a matcher with no real date window pairs decoys with missing payments and is caught", () => {
    const sloppy: typeof reconcile = (ledger, bank, opts) => reconcile(ledger, bank, { ...opts, toleranceDays: 10_000 });
    const r = runEval(1, 400, sloppy);
    expect(r.falseMatchesOnMissing).toBeGreaterThan(0);
  });
});

describe("performance budget", () => {
  it("reconciles 5,000 repayments against ~5,000 bank lines in well under a second", () => {
    const d = buildDataset(3, 5000);
    const t0 = Date.now();
    reconcile(d.ledger, d.bank);
    expect(Date.now() - t0).toBeLessThan(1000);
  }, 30_000);

  it("recording 5,000 repayments stays fast (ids and balances are not rescanned)", () => {
    const t0 = Date.now();
    buildDataset(4, 5000);
    expect(Date.now() - t0).toBeLessThan(3000);
  }, 30_000);
});

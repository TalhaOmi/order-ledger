import { reconcile } from "../src/reconcile";
import { buildDataset } from "./dataset";

/** Times reconcile() at growing sizes. Run: npm run bench */
export function bench(sizes: number[]) {
  return sizes.map((n) => {
    const d = buildDataset(7, n);
    const t0 = process.hrtime.bigint();
    const report = reconcile(d.ledger, d.bank);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    return { n, repayments: d.truth.size, bankLines: d.bank.length, ms: Math.round(ms), matches: report.matches.length };
  });
}

if (process.argv[1] && /bench\.[tj]s$/.test(process.argv[1])) {
  for (const r of bench((process.env.BENCH_SIZES ?? "500,2000,4000").split(",").map(Number))) console.log(`${String(r.repayments).padStart(6)} repayments x ${String(r.bankLines).padStart(6)} bank lines: ${String(r.ms).padStart(6)} ms  (${r.matches} matches)`);
}

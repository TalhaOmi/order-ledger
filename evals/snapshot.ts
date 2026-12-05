import { writeFileSync } from "node:fs";
import { reconcile } from "../src/reconcile";
import { buildDataset } from "./dataset";
// Dumps the full reports so before/after an optimisation can be diffed byte for byte.
const out = [1, 2, 3].map((s) => { const d = buildDataset(s, 600); return reconcile(d.ledger, d.bank); });
writeFileSync(process.argv[2]!, JSON.stringify(out));

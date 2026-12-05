import express, { NextFunction, Request, Response } from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseBankCsv } from "./csv";
import { LedgerError, ValidationError } from "./errors";
import { recordRepayment } from "./idempotency";
import { Ledger } from "./ledger";
import { reconcile } from "./reconcile";
import { orderInput, reconcileQuery, repaymentInput } from "./schemas";
import { Store } from "./store";
import { z } from "zod";

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new ValidationError(r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`));
  }
  return r.data;
}

export interface AppDeps {
  ledger: Ledger;
  store: Store;
  /** Directory of the built React app to serve, if it exists. */
  staticDir?: string;
}

export function createApp({ ledger, store, staticDir }: AppDeps) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(express.text({ type: ["text/csv", "text/plain"], limit: "1mb" }));

  app.get("/api/health", (_req, res) => res.json({ ok: true }));

  app.get("/api/orders", (_req, res) => res.json(ledger.summaries()));
  app.get("/api/repayments", (_req, res) => res.json(ledger.getRepayments()));

  app.post("/api/orders", (req, res) => {
    const order = ledger.createOrder(parse(orderInput, req.body));
    res.status(201).json(ledger.summary(order.id));
  });

  /** Send `Idempotency-Key: <unique string>` to make retries safe. See src/idempotency.ts. */
  app.post("/api/repayments", (req, res) => {
    const outcome = recordRepayment(ledger, store, parse(repaymentInput, req.body), req.header("idempotency-key"));
    if (outcome.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(outcome.status).json(outcome.body);
  });

  app.get("/api/bank-statement", (_req, res) => res.json(store.bankLines()));

  /** Replaces the whole statement. Send the CSV as the raw body with Content-Type: text/csv. */
  app.put("/api/bank-statement", (req, res) => {
    if (typeof req.body !== "string") throw new ValidationError(["Send the statement as text/csv"]);
    const lines = parseBankCsv(req.body);
    store.replaceBankLines(lines);
    res.json({ imported: lines.length });
  });

  app.get("/api/reconcile", (req, res) => {
    const { toleranceDays } = parse(reconcileQuery, req.query);
    res.json(reconcile(ledger, store.bankLines(), { toleranceDays }));
  });

  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

  if (staticDir && existsSync(join(staticDir, "index.html"))) {
    app.use(express.static(staticDir));
    app.get("*", (_req, res) => res.sendFile(join(staticDir, "index.html")));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message, details: err.details });
    if (err instanceof LedgerError) return res.status(err.status).json({ error: err.message });
    const status = (err as { status?: number }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return res.status(status).json({ error: status === 413 ? "Request body too large" : "Malformed request body" });
    }
    console.error(err);
    return res.status(500).json({ error: "Internal error" });
  });

  return app;
}

import { join, resolve } from "node:path";
import { createApp } from "./app";
import { Ledger } from "./ledger";
import { seedBank, seedLedger } from "./seed";
import { SqliteStore } from "./store";

const port = Number(process.env.PORT ?? 3001);
const dbPath = process.env.DB_PATH ?? "data/ledger.db";
const store = new SqliteStore(dbPath);

// First run only: load demo data so the UI is not empty. Set SEED_DEMO=0 to start blank.
const ledger =
  store.orders().length === 0 && process.env.SEED_DEMO !== "0"
    ? (seedBank(store), seedLedger(store))
    : new Ledger(store);

const app = createApp({ ledger, store, staticDir: resolve(join(__dirname, "..", "dist", "web")) });
const server = app.listen(port, () => console.log(`Ledger API on http://localhost:${port} (db: ${dbPath})`));

const shutdown = () => server.close(() => (store.close(), process.exit(0)));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

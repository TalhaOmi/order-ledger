import { mkdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { Ledger } from "../ledger";
import { SEED_BANK, seedDemoInto } from "../seed";
import { SqliteStore, Store } from "../store";
import { USER_ID } from "./tokens";

/**
 * One SQLite database per user. Isolation is structural: a request is handed the Ledger and
 * Store for the authenticated user's own file, so no tool has a user-id parameter to get wrong
 * and no query can reach another user's rows.
 */
export class Tenants {
  private stores = new Map<string, SqliteStore>();
  private readonly usersDir: string;

  constructor(dataDir: string) {
    this.usersDir = resolve(dataDir, "users");
    mkdirSync(this.usersDir, { recursive: true });
  }

  private pathFor(userId: string): string {
    if (!USER_ID.test(userId)) throw new Error("Invalid user id");
    const file = resolve(this.usersDir, `${userId}.db`);
    if (!file.startsWith(this.usersDir + sep)) throw new Error("Invalid user id"); // belt and braces
    return file;
  }

  store(userId: string): Store {
    let s = this.stores.get(userId);
    if (!s) {
      s = new SqliteStore(this.pathFor(userId));
      this.stores.set(userId, s);
    }
    return s;
  }

  /** A fresh Ledger per request: reads always see the database, and writes check current balances. */
  ledger(userId: string): Ledger {
    return new Ledger(this.store(userId));
  }

  /** Demo data for a brand-new user. Refuses if the user already has orders. */
  seedDemo(userId: string): void {
    const store = this.store(userId);
    if (store.orders().length > 0) throw new Error(`User "${userId}" already has data; not seeding`);
    seedDemoInto(new Ledger(store));
    store.replaceBankLines(SEED_BANK);
  }

  close(): void {
    for (const s of this.stores.values()) s.close();
    this.stores.clear();
  }
}

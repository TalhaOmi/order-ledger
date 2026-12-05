import { existsSync, rmSync } from "node:fs";
import { basename, resolve } from "node:path";
import { mcpPaths } from "./config";
import { Tenants } from "./tenants";
import { TokenRegistry } from "./tokens";

/**
 * Wipes the demo data and recreates two users: alice (demo data) and bob (empty).
 * Deletes data/mcp (or MCP_DATA_DIR) and the REST database (data/ledger.db or DB_PATH).
 * Stop the servers first: Windows will not delete files that are open.
 */
const { dataDir, usersFile } = mcpPaths();
const restDb = resolve(process.env.DB_PATH ?? "data/ledger.db");
const port = process.env.MCP_PORT ?? 3002;

const fail = (msg: string, code = 1): never => {
  console.error(msg);
  return process.exit(code);
};

// Refuse to delete a directory that does not look like ours (a mistyped MCP_DATA_DIR must not wipe a real folder).
if (existsSync(dataDir) && basename(dataDir) !== "mcp" && !existsSync(usersFile)) {
  fail(`Refusing to delete ${dataDir}: it is not named "mcp" and has no users.json. Point MCP_DATA_DIR at a dedicated folder.`);
}
if (!/\.db$/.test(restDb)) fail(`Refusing to delete ${restDb}: DB_PATH must end in .db`);

if (!process.argv.includes("--yes")) {
  fail(`This will DELETE:\n  ${dataDir}\n  ${restDb} (+ -wal, -shm)\nand create users alice (demo data) and bob.\nStop the servers, then re-run with --yes.`, 2);
}

try {
  rmSync(dataDir, { recursive: true, force: true });
  for (const f of [restDb, `${restDb}-wal`, `${restDb}-shm`]) rmSync(f, { force: true });
} catch (e) {
  fail(`Could not delete the old data (${(e as Error).message}). Stop the servers and try again.`);
}

const registry = new TokenRegistry(usersFile);
const alice = registry.add("alice", { name: "Alice" });
const bob = registry.add("bob", { name: "Bob" });
const tenants = new Tenants(dataDir);
tenants.seedDemo("alice");
tenants.close();

console.log("Demo reset. New tokens (shown once):\n");
console.log(`alice  ${alice.token}`);
console.log(`bob    ${bob.token}\n`);
console.log("Claude Code:");
console.log(`  claude mcp add --transport http ledger-alice http://127.0.0.1:${port}/mcp --header "Authorization: Bearer ${alice.token}"`);
console.log(`  claude mcp add --transport http ledger-bob http://127.0.0.1:${port}/mcp --header "Authorization: Bearer ${bob.token}"`);
console.log("(If those names already exist, run `claude mcp remove ledger-alice` and `claude mcp remove ledger-bob` first.)");

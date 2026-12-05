import { createMcpHttpApp } from "./http";
import { mcpPaths } from "./config";
import { Tenants } from "./tenants";
import { TokenRegistry } from "./tokens";

const { dataDir, usersFile } = mcpPaths();
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.MCP_PORT ?? 3002);

const registry = new TokenRegistry(usersFile);
const tenants = new Tenants(dataDir);
const app = createMcpHttpApp({
  registry,
  tenants,
  rateLimit: process.env.MCP_RATE_LIMIT ? { max: Number(process.env.MCP_RATE_LIMIT), windowMs: 60_000 } : undefined,
  allowedHosts: process.env.MCP_ALLOWED_HOSTS?.split(",").map((h) => h.trim()).filter(Boolean)
});

if (registry.users().length === 0) {
  console.error("No users yet. Create one with: npm run mcp:user -- add <id> [--demo]");
}

const server = app.listen(port, host, () => console.error(`Ledger MCP server on http://${host}:${port}/mcp (${registry.users().length} user(s))`));
const shutdown = () => server.close(() => (tenants.close(), process.exit(0)));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

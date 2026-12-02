import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { mcpPaths } from "./config";
import { Tenants } from "./tenants";
import { TokenRegistry } from "./tokens";
import { createLedgerMcpServer } from "./tools";

// stdout is the protocol channel: log to stderr only.
const { dataDir, usersFile } = mcpPaths();
const user = new TokenRegistry(usersFile).authenticate(process.env.LEDGER_TOKEN ?? "");
if (!user) {
  console.error("LEDGER_TOKEN is missing or not a valid token. Create one with: npm run mcp:user -- add <id>");
  process.exit(1);
}

const tenants = new Tenants(dataDir);
const server = createLedgerMcpServer({ user, tenants });
server.connect(new StdioServerTransport()).then(() => console.error(`Ledger MCP (stdio) ready for user "${user.id}"`));
process.on("SIGINT", () => (tenants.close(), process.exit(0)));

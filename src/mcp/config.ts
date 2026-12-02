import { join, resolve } from "node:path";

export function mcpPaths(env = process.env) {
  const dataDir = resolve(env.MCP_DATA_DIR ?? "data/mcp");
  return { dataDir, usersFile: join(dataDir, "users.json") };
}

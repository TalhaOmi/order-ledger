import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { NextFunction, Request, Response } from "express";
import { createLedgerMcpServer } from "./tools";
import type { Tenants } from "./tenants";
import { bearerToken, McpUser, TokenRegistry } from "./tokens";

export interface McpHttpDeps {
  registry: TokenRegistry;
  tenants: Tenants;
  log?: (line: string) => void;
  /** Host header names accepted (DNS-rebinding protection). Defaults to localhost names. */
  allowedHosts?: string[];
}

const rpcError = (res: Response, status: number, code: number, message: string) =>
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });

/**
 * Stateless Streamable HTTP endpoint. Every request is authenticated, then served by a server and
 * transport created just for that request and bound to that user. No session ids means there is
 * nothing to steal or replay across users.
 */
export function createMcpHttpApp({ registry, tenants, log = (l) => console.error(l), allowedHosts }: McpHttpDeps) {
  const app = express();
  app.disable("x-powered-by");
  app.use(hostHeaderValidation(allowedHosts ?? ["localhost", "127.0.0.1", "[::1]"]));

  app.get("/health", (_req, res) => res.json({ ok: true }));

  const authenticate = (req: Request, res: Response, next: NextFunction) => {
    const token = bearerToken(req.header("authorization"));
    const user = token ? registry.authenticate(token) : null;
    if (!user) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="order-ledger"');
      return rpcError(res, 401, -32001, "Unauthorized: send a valid token as 'Authorization: Bearer <token>'");
    }
    (req as Request & { mcpUser: McpUser }).mcpUser = user;
    next();
  };

  app.post("/mcp", authenticate, express.json({ limit: "1.5mb" }), async (req, res) => {
    const user = (req as Request & { mcpUser: McpUser }).mcpUser;
    const server = createLedgerMcpServer({ user, tenants, log });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) rpcError(res, 500, -32603, "Internal server error");
    }
  });

  // Stateless server: no server-initiated streams and no sessions to delete.
  const notAllowed = (_req: Request, res: Response) => {
    res.setHeader("Allow", "POST");
    rpcError(res, 405, -32000, "Method not allowed");
  };
  app.get("/mcp", authenticate, notAllowed);
  app.delete("/mcp", authenticate, notAllowed);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (status === 413) return rpcError(res, 413, -32000, "Request body too large");
    if (typeof status === "number" && status < 500) return rpcError(res, 400, -32700, "Parse error");
    console.error(err);
    return rpcError(res, 500, -32603, "Internal server error");
  });

  return app;
}

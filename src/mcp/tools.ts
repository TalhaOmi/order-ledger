import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { parseBankCsv } from "../csv";
import { LedgerError, ValidationError } from "../errors";
import { IDEMPOTENCY_KEY, recordRepayment } from "../idempotency";
import { reconcile } from "../reconcile";
import { orderInput, reconcileQuery, repaymentInput } from "../schemas";
import type { Tenants } from "./tenants";
import type { McpUser } from "./tokens";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (data: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const fail = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

export interface McpDeps {
  user: McpUser;
  tenants: Tenants;
  /** Audit line sink. Receives user id and tool name only, never arguments or tokens. */
  log?: (line: string) => void;
}

/**
 * Builds an MCP server bound to ONE authenticated user. Nothing in here accepts a user id from
 * the client; every tool resolves its data from `deps.user`.
 */
export function createLedgerMcpServer({ user, tenants, log = (l) => console.error(l) }: McpDeps): McpServer {
  const server = new McpServer(
    { name: "order-ledger", version: "1.0.0" },
    {
      instructions:
        "Orders and repayments ledger for the authenticated user only. All money is in integer cents " +
        "(10000 = $100.00). Reconciliation compares repayments to the user's imported bank statement."
    }
  );

  /** Runs a tool body, turning business-rule problems into tool errors the model can read and fix. */
  const run = (tool: string, body: () => unknown): ToolResult => {
    try {
      const result = ok(body());
      log(`mcp user=${user.id} tool=${tool} ok`);
      return result;
    } catch (e) {
      log(`mcp user=${user.id} tool=${tool} error`);
      if (e instanceof ValidationError) return fail([e.message, ...e.details.slice(1)].join("\n"));
      if (e instanceof LedgerError) return fail(e.message);
      console.error(e);
      return fail("Internal error");
    }
  };

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "List the user's orders with paid, outstanding (cents) and status (unpaid | partial | paid). Optional filters; results are paged.",
      inputSchema: {
        status: z.enum(["unpaid", "partial", "paid"]).optional().describe("Only orders with this status"),
        customer: z.string().max(120).optional().describe("Case-insensitive substring of the customer name"),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0)
      },
      annotations: readOnly
    },
    ({ status, customer, limit, offset }) =>
      run("list_orders", () => {
        const needle = customer?.toLowerCase();
        const all = tenants
          .ledger(user.id)
          .summaries()
          .filter((s) => (!status || s.status === status) && (!needle || s.order.customer.toLowerCase().includes(needle)));
        return { total: all.length, offset, orders: all.slice(offset, offset + limit) };
      })
  );

  server.registerTool(
    "get_order",
    {
      title: "Get order",
      description: "One order with its balance and every repayment recorded against it.",
      inputSchema: { orderId: z.string().min(1).max(64) },
      annotations: readOnly
    },
    ({ orderId }) =>
      run("get_order", () => {
        const ledger = tenants.ledger(user.id);
        const summary = ledger.summary(orderId); // throws LedgerError 404 for unknown ids
        return { ...summary, repayments: ledger.getRepayments().filter((r) => r.orderId === orderId) };
      })
  );

  server.registerTool(
    "run_reconciliation",
    {
      title: "Run reconciliation",
      description:
        "Compare the user's repayments with their imported bank statement. Matches by reference first, then by amount and date " +
        "within toleranceDays. Returns matches, mismatches, items missing on either side, and the ledger invariant check.",
      inputSchema: { toleranceDays: reconcileQuery.shape.toleranceDays },
      annotations: readOnly
    },
    ({ toleranceDays }) =>
      run("run_reconciliation", () => {
        const bankLines = tenants.store(user.id).bankLines();
        return { bankStatementLines: bankLines.length, ...reconcile(tenants.ledger(user.id), bankLines, { toleranceDays }) };
      })
  );

  if (user.readOnly) return server; // read-only tokens never get the write tools

  server.registerTool(
    "add_order",
    {
      title: "Add order",
      description: "Create an order. id and createdAt are generated if omitted.",
      inputSchema: orderInput.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    (args) =>
      run("add_order", () => {
        const ledger = tenants.ledger(user.id);
        const order = ledger.createOrder(args);
        return ledger.summary(order.id);
      })
  );

  server.registerTool(
    "add_repayment",
    {
      title: "Add repayment",
      description:
        "Record a repayment against an order. Rejected if it exceeds the outstanding balance. " +
        "Pass a unique idempotencyKey (for example a UUID) so that retrying after a timeout cannot record the payment twice: " +
        "a repeat with the same key and details returns the original result with replayed=true.",
      inputSchema: {
        ...repaymentInput.shape,
        idempotencyKey: z.string().regex(IDEMPOTENCY_KEY, "1-255 visible ASCII characters, no spaces").optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    ({ idempotencyKey, ...args }) =>
      run("add_repayment", () => {
        const outcome = recordRepayment(tenants.ledger(user.id), tenants.store(user.id), args, idempotencyKey);
        const { repayment, ...order } = outcome.body;
        return { repayment, order, replayed: outcome.replayed };
      })
  );

  server.registerTool(
    "import_bank_statement",
    {
      title: "Import bank statement",
      description:
        "Replace the user's bank statement with CSV text. Needs date (YYYY-MM-DD) and amount columns; reference and order are optional. Credits only. " +
        "Replaces the previous statement; on any bad row nothing is imported.",
      inputSchema: { csv: z.string().min(1).max(1_000_000) },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
    },
    ({ csv }) =>
      run("import_bank_statement", () => {
        const lines = parseBankCsv(csv);
        tenants.store(user.id).replaceBankLines(lines);
        return { imported: lines.length };
      })
  );

  return server;
}

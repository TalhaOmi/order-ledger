import { z } from "zod";
import { isValidIsoDate } from "./dates";

const isoDate = z
  .string()
  .refine(isValidIsoDate, { message: "must be a real date in YYYY-MM-DD format" });

const id = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/, "may only contain letters, numbers, . _ -");
const cents = z.number().int().positive().max(10_000_000_000, "amount is too large");

export const orderInput = z
  .object({
    id: id.optional(),
    customer: z.string().trim().min(1).max(120),
    amountCents: cents,
    createdAt: isoDate.optional()
  })
  .strict();

export const repaymentInput = z
  .object({
    id: id.optional(),
    orderId: id,
    amountCents: cents,
    paidAt: isoDate.optional()
  })
  .strict();

export const reconcileQuery = z.object({
  toleranceDays: z.coerce.number().int().min(0).max(30).default(3)
});

export type OrderInput = z.infer<typeof orderInput>;
export type RepaymentInput = z.infer<typeof repaymentInput>;

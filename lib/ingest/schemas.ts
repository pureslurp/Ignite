import { z } from "zod";

const exclusionSchema = z.enum([
  "investment",
  "income_credit",
  "transfer",
  "user_excluded",
  "reimbursable",
  "card_payment",
]);

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "color must be #rrggbb");

export const createCategorySchema = z
  .object({
    name: z.string().trim().min(1, "name is required").max(100),
    color: hexColorSchema.optional(),
    countsTowardSpending: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1, "name is required").max(100).optional(),
    color: hexColorSchema.optional(),
    countsTowardSpending: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

const matchTypeSchema = z.enum(["contains", "starts_with", "regex"]);

const actionSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("set_category"),
      categoryId: z.string().trim().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("exclude_spending"),
      reason: z.enum(["investment", "transfer"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_category_and_exclude"),
      categoryId: z.string().trim().min(1),
      exclude: z.boolean(),
    })
    .strict(),
]);

export const createRuleSchema = z
  .object({
    priority: z.number().finite(),
    pattern: z.string().trim().min(1, "pattern is required").max(200),
    matchType: matchTypeSchema,
    matchAmount: z.number().finite().nullable().optional(),
    action: actionSchema,
    dryRun: z.boolean().optional(),
  })
  .strict();

export const updateRuleSchema = z
  .object({
    priority: z.number().finite().optional(),
    pattern: z.string().trim().min(1, "pattern is required").max(200).optional(),
    matchType: matchTypeSchema.optional(),
    matchAmount: z.number().finite().nullable().optional(),
    action: actionSchema.optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export const updateTransactionSchema = z
  .object({
    category: z.string().trim().min(1, "category is required").optional(),
    notes: z.string().max(5000).nullable().optional(),
    needsReview: z.boolean().optional(),
    reimbursable: z.boolean().optional(),
    exclusionReason: exclusionSchema.nullable().optional(),
    oneOff: z.boolean().optional(),
    force: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export const deleteMutationSchema = z
  .object({
    force: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export const listTransactionsSchema = z
  .object({
    month: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    category: z.string().optional(),
    needsReview: z.boolean().optional(),
    q: z.string().optional(),
  })
  .strict();

export const searchTransactionsSchema = listTransactionsSchema.extend({
  q: z.string().trim().min(1, "q is required"),
});

export const summarySchema = z
  .object({
    from: z.string(),
    to: z.string(),
    today: z.string().optional(),
  })
  .strict();

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateRuleInput = z.infer<typeof createRuleSchema>;
export type UpdateRuleInput = z.infer<typeof updateRuleSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;

export function parseWith<T>(
  schema: z.ZodType<T>,
  value: unknown
): { ok: true; value: T } | { ok: false; error: string } {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request" };
  }
  return { ok: true, value: parsed.data };
}

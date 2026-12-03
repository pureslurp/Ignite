import type { AuthInfo, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { isAdminConfigured } from "@/lib/firebase/admin";
import { resolveSummaryToday } from "@/lib/analytics/months";
import { isSummaryRange } from "@/lib/analytics/summary";
import { readIngestSummary } from "@/lib/ingest/apply";
import {
  createCategory,
  createRule,
  deleteRule,
  readIngestConfig,
  updateCategory,
  updateRule,
  type IngestOutcome,
} from "@/lib/ingest/catalog";
import { listIngestTransactions, parseIngestListQuery } from "@/lib/ingest/list";
import { deleteTransaction, updateTransaction } from "@/lib/ingest/mutations";
import {
  createCategorySchema,
  createRuleSchema,
  deleteMutationSchema,
  listTransactionsSchema,
  searchTransactionsSchema,
  summarySchema,
  updateCategorySchema,
  updateRuleSchema,
  updateTransactionSchema,
} from "@/lib/ingest/schemas";

type ToolCtx = { http?: { authInfo?: AuthInfo } };

function toolJson(body: unknown, isError = false) {
  const structured = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
  return {
    ...(isError ? { isError: true as const } : {}),
    content: [{ type: "text" as const, text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function isOutcome(value: unknown): value is IngestOutcome<Record<string, unknown>> {
  return (
    !!value &&
    typeof value === "object" &&
    "ok" in value &&
    "status" in value &&
    "body" in value
  );
}

function callerUid(ctx: ToolCtx): string | null {
  const uid = ctx.http?.authInfo?.extra?.uid;
  if (typeof uid === "string" && uid.trim()) return uid.trim();
  const clientId = ctx.http?.authInfo?.clientId;
  if (typeof clientId === "string" && clientId.trim()) return clientId.trim();
  return null;
}

async function guarded(
  ctx: ToolCtx,
  run: (uid: string) => Promise<unknown>
) {
  const uid = callerUid(ctx);
  if (!uid) return toolJson({ error: "Unauthorized" }, true);
  if (!isAdminConfigured()) return toolJson({ error: "Server not configured" }, true);
  try {
    const value = await run(uid);
    if (isOutcome(value)) return toolJson(value.body, !value.ok);
    return toolJson(value);
  } catch (err) {
    console.error(
      "ingest mcp tool failed",
      err instanceof Error ? err.message : "unknown error"
    );
    return toolJson({ error: "Ingest failed" }, true);
  }
}

const idSchema = z.object({ id: z.string().trim().min(1, "id is required") }).strict();

export function registerIngestTools(server: McpServer): void {
  server.registerTool(
    "get_config",
    {
      title: "Get config",
      description:
        "Categories, issuer category mappings, and import rules for the ingest user.",
      inputSchema: z.object({}).strict(),
    },
    async (_args, ctx) => guarded(ctx, (uid) => readIngestConfig(uid))
  );

  server.registerTool(
    "list_transactions",
    {
      title: "List transactions",
      description:
        "Transactions for month=YYYY-MM or an inclusive from/to date range. Optional category (name or id; unknown is an error), needsReview, and q. At most 500 rows; totals cover every match.",
      inputSchema: listTransactionsSchema,
    },
    async (args, ctx) => {
      const parsed = parseIngestListQuery(args);
      if (!parsed.ok) return toolJson({ error: parsed.error }, true);
      return guarded(ctx, async (uid) => {
        const listed = await listIngestTransactions(uid, parsed.value);
        if (!listed.ok) {
          return { ok: false as const, status: 400 as const, body: { error: listed.error } };
        }
        return listed.value;
      });
    }
  );

  server.registerTool(
    "search_transactions",
    {
      title: "Search transactions",
      description:
        "Case-insensitive search across description, merchant, notes, and account. Requires q plus month or from and to. Same filters as list_transactions.",
      inputSchema: searchTransactionsSchema,
    },
    async (args, ctx) => {
      const parsed = parseIngestListQuery(args);
      if (!parsed.ok) return toolJson({ error: parsed.error }, true);
      return guarded(ctx, async (uid) => {
        const listed = await listIngestTransactions(uid, parsed.value);
        if (!listed.ok) {
          return { ok: false as const, status: 400 as const, body: { error: listed.error } };
        }
        return listed.value;
      });
    }
  );

  server.registerTool(
    "get_summary",
    {
      title: "Get summary",
      description:
        "Typical-vs-total spending for an inclusive YYYY-MM range. today=YYYY-MM-DD overrides the America/Detroit cutoff.",
      inputSchema: summarySchema,
    },
    async (args, ctx) => {
      if (!isSummaryRange(args.from, args.to)) {
        return toolJson(
          {
            error:
              "from and to must be YYYY-MM, with from <= to and at most 120 months",
          },
          true
        );
      }
      const today = resolveSummaryToday(args.today ?? null);
      if (!today.ok) return toolJson({ error: today.error }, true);
      return guarded(ctx, (uid) =>
        readIngestSummary(uid, args.from, args.to, today.today)
      );
    }
  );

  server.registerTool(
    "create_category",
    {
      title: "Create category",
      description:
        "Create a category. Name must be unique. Color, if set, must be #rrggbb; the default is #0ea5e9. countsTowardSpending defaults to true. dryRun does not write.",
      inputSchema: createCategorySchema,
    },
    async (args, ctx) =>
      guarded(ctx, (uid) => createCategory(uid, args, { source: "mcp" }))
  );

  server.registerTool(
    "update_category",
    {
      title: "Update category",
      description:
        "Rename, recolor, or change countsTowardSpending. Color must be #rrggbb. Does not rewrite existing transactions. Cannot rename Uncategorized or change its countsTowardSpending. dryRun does not write.",
      inputSchema: updateCategorySchema.extend(idSchema.shape).strict(),
    },
    async (args, ctx) =>
      guarded(ctx, (uid) => {
        const { id, ...patch } = args;
        return updateCategory(uid, id, patch, { source: "mcp" });
      })
  );

  server.registerTool(
    "create_rule",
    {
      title: "Create import rule",
      description:
        "Create an import rule. categoryId must exist. regex patterns must compile. dryRun does not write.",
      inputSchema: createRuleSchema,
    },
    async (args, ctx) =>
      guarded(ctx, (uid) => createRule(uid, args, { source: "mcp" }))
  );

  server.registerTool(
    "update_rule",
    {
      title: "Update import rule",
      description: "Partially update an import rule. dryRun does not write.",
      inputSchema: updateRuleSchema.extend(idSchema.shape).strict(),
    },
    async (args, ctx) =>
      guarded(ctx, (uid) => {
        const { id, ...patch } = args;
        return updateRule(uid, id, patch, { source: "mcp" });
      })
  );

  server.registerTool(
    "delete_rule",
    {
      title: "Delete import rule",
      description: "Hard-delete an import rule. dryRun does not write.",
      inputSchema: idSchema.extend(deleteMutationSchema.shape).strict(),
    },
    async (args, ctx) =>
      guarded(ctx, (uid) =>
        deleteRule(uid, args.id, args.dryRun === true, { source: "mcp" })
      )
  );

  server.registerTool(
    "update_transaction",
    {
      title: "Update transaction",
      description:
        "Patch one transaction by Firestore id or externalId. Any successful edit sets userEdited. categorySource becomes user only when the category or an exclusion changes (exclusionReason, reimbursable, or countsTowardSpending from the category); a notes-only edit leaves categorySource as it was. A category change keeps an explicit exclusion (user_excluded, card_payment, or reimbursable) unless the body sets exclusionReason or reimbursable. A userEdited row is skipped unless force is true. dryRun does not write.",
      inputSchema: updateTransactionSchema.extend(idSchema.shape).strict(),
    },
    async (args, ctx) =>
      guarded(ctx, (uid) => {
        const { id, ...patch } = args;
        return updateTransaction(uid, id, patch, { source: "mcp" });
      })
  );

  server.registerTool(
    "delete_transaction",
    {
      title: "Delete transaction",
      description:
        "Hard-delete one transaction by Firestore id or externalId. A userEdited row is skipped unless force is true. dryRun does not write.",
      inputSchema: idSchema.extend(deleteMutationSchema.shape).strict(),
    },
    async (args, ctx) =>
      guarded(ctx, (uid) => deleteTransaction(uid, args.id, args, { source: "mcp" }))
  );
}

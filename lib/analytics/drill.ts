import { drillDateBounds } from "@/lib/analytics/months";

export type SpendFilter = "all" | "spending" | "excluded";

export interface TransactionDrill {
  month: string | null;
  from: string | null;
  to: string | null;
  category: string | null;
  merchant: string | null;
  needsReview: boolean;
  oneOff: boolean;
  spend: SpendFilter | null;
}

type ParamSource = { get(name: string): string | null };

export function parseTransactionDrill(params: ParamSource): TransactionDrill {
  const spend = params.get("spend");
  return {
    month: params.get("month"),
    from: params.get("from"),
    to: params.get("to"),
    category: params.get("category"),
    merchant: params.get("merchant"),
    needsReview: params.get("needsReview") === "1",
    oneOff: params.get("oneOff") === "1",
    spend: spend === "all" || spend === "spending" || spend === "excluded" ? spend : null,
  };
}

export function transactionHref(
  query: Partial<{
    month: string;
    from: string;
    to: string;
    category: string;
    merchant: string;
    needsReview: boolean;
    oneOff: boolean;
    spend: SpendFilter;
  }>
): string {
  const params = new URLSearchParams();
  if (query.month) params.set("month", query.month);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.category) params.set("category", query.category);
  if (query.merchant) params.set("merchant", query.merchant);
  if (query.needsReview) params.set("needsReview", "1");
  if (query.oneOff) params.set("oneOff", "1");
  if (query.spend) params.set("spend", query.spend);
  const text = params.toString();
  return text ? `/transactions?${text}` : "/transactions";
}

export function drillBounds(drill: TransactionDrill): { from: string; to: string } | null {
  return drillDateBounds({
    month: drill.month,
    from: drill.from,
    to: drill.to,
  });
}

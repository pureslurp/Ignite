import { isCivilDate } from "@/lib/analytics/months";
import { getAdminFirestore } from "@/lib/firebase/admin";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import { categoryFromDoc } from "@/lib/ingest/catalog";
import {
  parseMonth,
  summarizeIngestMonth,
  type IngestMonthRow,
} from "@/lib/ingest/plan";
import { txFromDoc } from "@/lib/sync/transaction-record";
import type { Category, Transaction } from "@/types";

/** Response cap for list/search. Totals still cover every matching row. */
export const INGEST_LIST_CAP = 500;

export interface ResolvedIngestList {
  from: string;
  to: string;
  /** Set only when the caller passed month=YYYY-MM. */
  month?: string;
  category?: string;
  needsReview?: boolean;
  q?: string;
}

export interface IngestListResult {
  month?: string;
  from: string;
  to: string;
  transactions: IngestMonthRow[];
  totals: { byCategory: Record<string, number>; spending: number };
  truncated: boolean;
}

export function parseIngestListQuery(input: {
  month?: string | null;
  from?: string | null;
  to?: string | null;
  category?: string | null;
  needsReview?: boolean | string | null;
  q?: string | null;
}): { ok: true; value: ResolvedIngestList } | { ok: false; error: string } {
  const monthRaw = input.month?.trim() ?? "";
  const fromRaw = input.from?.trim() ?? "";
  const toRaw = input.to?.trim() ?? "";
  const hasMonth = monthRaw.length > 0;
  const hasFrom = fromRaw.length > 0;
  const hasTo = toRaw.length > 0;

  if (hasMonth && (hasFrom || hasTo)) {
    return { ok: false, error: "Use month or from and to, not both" };
  }

  let from: string;
  let to: string;
  let month: string | undefined;
  if (hasMonth) {
    const bounds = parseMonth(monthRaw);
    if (!bounds) return { ok: false, error: "month must be YYYY-MM" };
    from = bounds.start;
    to = bounds.end;
    month = `${bounds.start.slice(0, 7)}`;
  } else if (!hasFrom && !hasTo) {
    return { ok: false, error: "month must be YYYY-MM" };
  } else if (!hasFrom || !hasTo || !isCivilDate(fromRaw) || !isCivilDate(toRaw)) {
    return { ok: false, error: "from and to must be YYYY-MM-DD" };
  } else if (fromRaw > toRaw) {
    return { ok: false, error: "from must be on or before to" };
  } else {
    from = fromRaw;
    to = toRaw;
  }

  let needsReview: boolean | undefined;
  if (typeof input.needsReview === "boolean") {
    needsReview = input.needsReview;
  } else if (input.needsReview != null && String(input.needsReview).trim() !== "") {
    const flag = String(input.needsReview).trim().toLowerCase();
    if (flag === "true") needsReview = true;
    else if (flag === "false") needsReview = false;
    else return { ok: false, error: "needsReview must be true or false" };
  }

  const category = input.category?.trim() || undefined;
  const q = input.q?.trim() || undefined;
  return {
    ok: true,
    value: {
      from,
      to,
      ...(month ? { month } : {}),
      ...(category ? { category } : {}),
      ...(needsReview !== undefined ? { needsReview } : {}),
      ...(q ? { q } : {}),
    },
  };
}

export function parseIngestListParams(params: URLSearchParams) {
  return parseIngestListQuery({
    month: params.get("month"),
    from: params.get("from"),
    to: params.get("to"),
    category: params.get("category"),
    needsReview: params.get("needsReview"),
    q: params.get("q"),
  });
}

function categoryIdSet(
  categories: Category[],
  raw: string
): { ok: true; ids: Set<string> } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const byId = categories.find((c) => c.id === trimmed);
  if (byId) return { ok: true, ids: new Set([byId.id]) };
  const name = trimmed.toLowerCase();
  const byName = categories.filter((c) => c.name.trim().toLowerCase() === name);
  if (byName.length > 0) return { ok: true, ids: new Set(byName.map((c) => c.id)) };
  if (name === "uncategorized" || trimmed === UNCATEGORIZED_ID) {
    return { ok: true, ids: new Set([UNCATEGORIZED_ID]) };
  }
  return { ok: false, error: "Unknown category" };
}

function matchesCategory(
  t: Transaction,
  ids: Set<string> | null
): boolean {
  if (!ids) return true;
  if (ids.size === 0) return false;
  const id = t.categoryId || UNCATEGORIZED_ID;
  return ids.has(id);
}

function matchesQuery(t: Transaction, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [t.description, t.merchant, t.notes, t.account, t.accountLabel]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join("\n")
    .toLowerCase();
  return hay.includes(needle);
}

export function presentIngestList(
  query: ResolvedIngestList,
  transactions: Transaction[],
  categories: Category[]
): { ok: true; value: IngestListResult } | { ok: false; error: string } {
  let ids: Set<string> | null = null;
  if (query.category) {
    const resolved = categoryIdSet(categories, query.category);
    if (!resolved.ok) return resolved;
    ids = resolved.ids;
  }
  const filtered = transactions.filter((t) => {
    if (t.date < query.from || t.date > query.to) return false;
    if (!matchesCategory(t, ids)) return false;
    if (query.needsReview === true && t.needsReview !== true) return false;
    if (query.needsReview === false && t.needsReview === true) return false;
    if (query.q && !matchesQuery(t, query.q)) return false;
    return true;
  });
  filtered.sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );
  const summary = summarizeIngestMonth(
    query.month ?? query.from.slice(0, 7),
    filtered,
    categories
  );
  const truncated = summary.transactions.length > INGEST_LIST_CAP;
  return {
    ok: true,
    value: {
      ...(query.month ? { month: query.month } : {}),
      from: query.from,
      to: query.to,
      transactions: truncated
        ? summary.transactions.slice(0, INGEST_LIST_CAP)
        : summary.transactions,
      totals: summary.totals,
      truncated,
    },
  };
}

export async function listIngestTransactions(
  uid: string,
  query: ResolvedIngestList
): Promise<{ ok: true; value: IngestListResult } | { ok: false; error: string }> {
  const user = getAdminFirestore().collection("users").doc(uid);
  const [txSnap, catSnap] = await Promise.all([
    user
      .collection("transactions")
      .where("date", ">=", query.from)
      .where("date", "<=", query.to)
      .get(),
    user.collection("categories").get(),
  ]);
  const categories = catSnap.docs.map((d) =>
    categoryFromDoc(d.id, d.data() as Record<string, unknown>)
  );
  const transactions = txSnap.docs.map((d) =>
    txFromDoc(d.id, d.data() as Record<string, unknown>)
  );
  return presentIngestList(query, transactions, categories);
}

import type {
  Category,
  CategorySource,
  ExclusionReason,
  ImportRule,
  Transaction,
  TransactionSource,
} from "@/types";
import { UNCATEGORIZED_ID } from "@/lib/constants";
import { applyImportRules } from "@/lib/csv/parse";
import { spendingAmountForTransaction } from "@/lib/spending-amount";
import { findCutoverMatch } from "@/lib/ingest/cutover";
import { dedupeHashSync, ingestDocId } from "@/lib/ingest/ids";

export const INGEST_MAX_BYTES = 750_000;
export const INGEST_MAX_ROWS = 500;

const EXCLUSION_VALUES = new Set<string>([
  "investment",
  "income_credit",
  "transfer",
  "user_excluded",
  "reimbursable",
  "card_payment",
]);

export interface IngestRow {
  externalId: string;
  account: string;
  date: string;
  amount: number;
  direction: "in" | "out";
  description: string;
  merchant?: string;
  memo?: string;
  pending: boolean;
  category?: string;
  issuerCategory?: string;
  confidence?: string;
  /** Undefined when the payload omitted `counts`. */
  counts?: boolean;
  exclusionReason: ExclusionReason;
  reimbursable: boolean;
  splitExcludedAmount?: number;
  note?: string;
  netRefund: boolean;
  replacesExternalId?: string;
  /** Bot asked for review even when a category name was sent. */
  needsReview: boolean;
  /** When true, the payload category beats an import rule. */
  forceCategory: boolean;
}

export interface IngestRequest {
  source: string;
  dryRun: boolean;
  createMissingCategories: boolean;
  /**
   * When set, loose CSV adoption runs only for legacy rows dated before this
   * day. Exact dedupe-hash adoption stays on either way.
   */
  cutoverBefore?: string;
  transactions: IngestRow[];
}

export interface IngestContext {
  categories: Category[];
  rules: ImportRule[];
  issuerMap: Record<string, string>;
  existing: Transaction[];
  /** CSV rows (no externalId) in the overlap window, for cutover matching. */
  csvCandidates: Transaction[];
}

export interface IngestTotals {
  byCategory: Record<string, number>;
  month: string;
}

export type CategorySourceCounts = Record<CategorySource, number>;

export interface IngestResult {
  inserted: number;
  updated: number;
  skippedUserEdited: number;
  replacedPending: number;
  unknownCategories: string[];
  needsReview: number;
  categorySources: CategorySourceCounts;
  totals: IngestTotals;
}

export interface IngestPlan extends IngestResult {
  writes: Transaction[];
  deleteIds: string[];
  newCategories: Category[];
}

export type ParseResult =
  | { ok: true; value: IngestRequest }
  | { ok: false; status: 400 | 413; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const month = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, month - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === d
  );
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeIngestSource(source: string): TransactionSource {
  const s = source.toLowerCase();
  if (s === "csv" || s === "plaid" || s === "manual") return s;
  return "plaid";
}

function parseRow(
  raw: unknown,
  index: number
): { ok: true; row: IngestRow } | { ok: false; status: 400; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, status: 400, error: `transactions[${index}] must be an object` };
  }
  const externalId = typeof raw.externalId === "string" ? raw.externalId.trim() : "";
  if (!externalId || externalId.length > 200) {
    return {
      ok: false,
      status: 400,
      error: `transactions[${index}].externalId is required`,
    };
  }
  const date = typeof raw.date === "string" ? raw.date.trim() : "";
  if (!isIsoDate(date)) {
    return {
      ok: false,
      status: 400,
      error: `transactions[${index}].date must be YYYY-MM-DD`,
    };
  }
  if (typeof raw.amount !== "number" || !Number.isFinite(raw.amount)) {
    return {
      ok: false,
      status: 400,
      error: `transactions[${index}].amount must be a number`,
    };
  }
  let direction: "in" | "out" = "out";
  if (raw.direction != null) {
    if (raw.direction !== "in" && raw.direction !== "out") {
      return {
        ok: false,
        status: 400,
        error: `transactions[${index}].direction must be in or out`,
      };
    }
    direction = raw.direction;
  }
  let exclusionReason: ExclusionReason = null;
  if (raw.exclusionReason != null && raw.exclusionReason !== "") {
    if (
      typeof raw.exclusionReason !== "string" ||
      !EXCLUSION_VALUES.has(raw.exclusionReason)
    ) {
      return {
        ok: false,
        status: 400,
        error: `transactions[${index}].exclusionReason is invalid`,
      };
    }
    exclusionReason = raw.exclusionReason as ExclusionReason;
  }
  const account =
    (typeof raw.account === "string" && raw.account.trim()) ||
    (typeof raw.accountLabel === "string" && raw.accountLabel.trim()) ||
    "";
  if (!account) {
    return {
      ok: false,
      status: 400,
      error: `transactions[${index}].account is required`,
    };
  }
  const description =
    typeof raw.description === "string" ? raw.description.trim().slice(0, 500) : "";
  const noteRaw =
    typeof raw.note === "string"
      ? raw.note
      : typeof raw.notes === "string"
        ? raw.notes
        : "";
  const replaces =
    typeof raw.replacesExternalId === "string" ? raw.replacesExternalId.trim() : "";
  const split =
    typeof raw.splitExcludedAmount === "number" &&
    Number.isFinite(raw.splitExcludedAmount) &&
    raw.splitExcludedAmount > 0
      ? roundMoney(raw.splitExcludedAmount)
      : undefined;

  return {
    ok: true,
    row: {
      externalId,
      account,
      date,
      amount: raw.amount,
      direction,
      description,
      merchant:
        typeof raw.merchant === "string" && raw.merchant.trim()
          ? raw.merchant.trim().slice(0, 200)
          : undefined,
      memo:
        typeof raw.memo === "string" && raw.memo.trim()
          ? raw.memo.trim().slice(0, 500)
          : undefined,
      pending: raw.pending === true,
      category:
        typeof raw.category === "string" && raw.category.trim()
          ? raw.category.trim()
          : undefined,
      issuerCategory:
        typeof raw.issuerCategory === "string" && raw.issuerCategory.trim()
          ? raw.issuerCategory.trim()
          : undefined,
      confidence:
        typeof raw.confidence === "string" ? raw.confidence.trim() : undefined,
      counts: typeof raw.counts === "boolean" ? raw.counts : undefined,
      exclusionReason,
      reimbursable: raw.reimbursable === true,
      splitExcludedAmount: split,
      note: noteRaw.trim() ? noteRaw.trim().slice(0, 2000) : undefined,
      netRefund: raw.netRefund === true,
      replacesExternalId: replaces || undefined,
      needsReview: raw.needsReview === true,
      forceCategory: raw.forceCategory === true,
    },
  };
}

export function parseIngestRequest(body: unknown): ParseResult {
  if (!isRecord(body)) {
    return { ok: false, status: 400, error: "Expected a JSON object" };
  }
  if (body.mode != null && body.mode !== "upsert") {
    return { ok: false, status: 400, error: "mode must be upsert" };
  }
  const source =
    typeof body.source === "string" && body.source.trim()
      ? body.source.trim().slice(0, 40)
      : "plaid";
  if (!Array.isArray(body.transactions)) {
    return { ok: false, status: 400, error: "transactions must be an array" };
  }
  if (body.transactions.length > INGEST_MAX_ROWS) {
    return {
      ok: false,
      status: 413,
      error: `More than ${INGEST_MAX_ROWS} transactions`,
    };
  }
  let cutoverBefore: string | undefined;
  if (body.cutoverBefore != null && body.cutoverBefore !== "") {
    if (typeof body.cutoverBefore !== "string" || !isIsoDate(body.cutoverBefore.trim())) {
      return { ok: false, status: 400, error: "cutoverBefore must be YYYY-MM-DD" };
    }
    cutoverBefore = body.cutoverBefore.trim();
  }
  const transactions: IngestRow[] = [];
  for (let i = 0; i < body.transactions.length; i++) {
    const parsed = parseRow(body.transactions[i], i);
    if (!parsed.ok) return parsed;
    transactions.push(parsed.row);
  }
  return {
    ok: true,
    value: {
      source,
      dryRun: body.dryRun === true,
      createMissingCategories: body.createMissingCategories === true,
      ...(cutoverBefore ? { cutoverBefore } : {}),
      transactions,
    },
  };
}

function findCategory(categories: Category[], name: string): Category | undefined {
  const n = name.trim().toLowerCase();
  return categories.find((c) => c.name.trim().toLowerCase() === n);
}

function modalMonth(dates: string[]): string {
  const counts = new Map<string, number>();
  for (const date of dates) {
    const month = date.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  let best = "";
  let n = -1;
  for (const [month, count] of counts) {
    if (count > n) {
      best = month;
      n = count;
    }
  }
  return best;
}

function isRealCategory(categoryId: string | null | undefined): boolean {
  return !!categoryId && categoryId !== UNCATEGORIZED_ID;
}

/**
 * Copy only legacy fields Sean actually set. A null or Uncategorized category,
 * a blank note, a zero split, or a missing exclusion stays off the Plaid row.
 * `userEdited` is set only when something real was copied. Incoming
 * `needsReview` is left in place unless a real category replaces the fallback.
 */
function carryUserEdits(
  target: Transaction,
  edited: Transaction,
  askedForReview: boolean
): Transaction {
  const carried: Partial<Transaction> = {};
  let carriedSomething = false;
  const carriedCategory = isRealCategory(edited.categoryId);

  if (carriedCategory) {
    carried.categoryId = edited.categoryId;
    carried.categorySource = "user";
    if (edited.countsTowardSpending === false) {
      carried.countsTowardSpending = false;
    }
    carriedSomething = true;
  }
  const notes = edited.notes?.trim();
  if (notes) {
    carried.notes = notes;
    carriedSomething = true;
  }
  if (edited.splitExcludedAmount != null && edited.splitExcludedAmount > 0) {
    carried.splitExcludedAmount = edited.splitExcludedAmount;
    carriedSomething = true;
  }
  if (edited.exclusionReason) {
    carried.exclusionReason = edited.exclusionReason;
    carried.countsTowardSpending = false;
    carriedSomething = true;
  }
  if (edited.reimbursable === true) {
    carried.reimbursable = true;
    carriedSomething = true;
  }
  if (edited.oneOff === true || edited.oneOff === false) {
    carried.oneOff = edited.oneOff;
    carriedSomething = true;
  }
  if (!carriedSomething) return target;
  return {
    ...target,
    ...carried,
    userEdited: true,
    ...(carriedCategory
      ? { needsReview: askedForReview ? true : undefined }
      : {}),
  };
}

function categoryCountsAs(
  cat: Category | undefined
): { counts: boolean; reason: ExclusionReason } | null {
  if (!cat || cat.countsTowardSpending) return null;
  const reason: ExclusionReason =
    cat.name.trim().toLowerCase() === "transfer" ? "transfer" : "investment";
  return { counts: false, reason };
}

export function planIngest(
  request: IngestRequest,
  context: IngestContext,
  options?: { now?: number; createId?: () => string }
): IngestPlan {
  const now = options?.now ?? Date.now();
  const createId = options?.createId ?? (() => crypto.randomUUID());
  const source = normalizeIngestSource(request.source);
  const categories = [...context.categories];
  const newCategories: Category[] = [];
  const unknown: string[] = [];
  const unknownSeen = new Set<string>();
  const live = new Map(context.existing.map((t) => [t.id, t]));
  const deleted = new Set<string>();
  const claimedCutover = new Set<string>();
  const writes: Transaction[] = [];
  let inserted = 0;
  let updated = 0;
  let skippedUserEdited = 0;
  let replacedPending = 0;

  function rememberUnknown(name: string) {
    const key = name.trim().toLowerCase();
    if (unknownSeen.has(key)) return;
    unknownSeen.add(key);
    unknown.push(name.trim());
  }

  function createCategory(name: string): Category {
    const sortOrder =
      categories.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
    const cat: Category = {
      id: createId(),
      name: name.trim(),
      color: "#0ea5e9",
      sortOrder: sortOrder >= 999 ? 50 : sortOrder,
      countsTowardSpending: true,
      createdAt: now,
      updatedAt: now,
    };
    categories.push(cat);
    newCategories.push(cat);
    return cat;
  }

  for (const row of request.transactions) {
    const id = ingestDocId(source, row.externalId);
    const existing = deleted.has(id) ? undefined : live.get(id);
    const pendingId = row.replacesExternalId
      ? ingestDocId(source, row.replacesExternalId)
      : undefined;
    const pending =
      pendingId && pendingId !== id && !deleted.has(pendingId)
        ? live.get(pendingId)
        : undefined;

    const uncertain = row.confidence?.toLowerCase() === "uncertain";
    const askedForReview = uncertain || row.needsReview;
    let needsReview = askedForReview;
    let categoryId: string | null = UNCATEGORIZED_ID;
    let countsTowardSpending = true;
    let exclusionReason: ExclusionReason = null;
    let resolvedCat: Category | undefined;
    let categorySource: CategorySource = "none";

    const amountAbs = roundMoney(Math.abs(row.amount));
    const ruled = applyImportRules(
      row.description,
      row.merchant,
      row.memo,
      amountAbs,
      context.rules,
      categories,
      row.issuerCategory,
      context.issuerMap
    );
    const ruleCategory = isRealCategory(ruled.categoryId);
    const useRule = !row.forceCategory && ruleCategory;

    if (useRule) {
      categoryId = ruled.categoryId ?? UNCATEGORIZED_ID;
      resolvedCat = categories.find((c) => c.id === categoryId);
      countsTowardSpending = ruled.countsTowardSpending;
      exclusionReason = ruled.exclusionReason;
      categorySource = "rule";
      const gated = categoryCountsAs(resolvedCat);
      if (gated) {
        countsTowardSpending = false;
        exclusionReason = exclusionReason ?? gated.reason;
      }
    } else if (row.category) {
      const found = findCategory(categories, row.category);
      if (found) {
        categoryId = found.id;
        resolvedCat = found;
      } else if (row.category.trim().toLowerCase() === "uncategorized") {
        categoryId = UNCATEGORIZED_ID;
      } else if (request.createMissingCategories) {
        resolvedCat = createCategory(row.category);
        categoryId = resolvedCat.id;
      } else {
        rememberUnknown(row.category);
        categoryId = UNCATEGORIZED_ID;
      }
      categorySource = "bot";
      const gated = categoryCountsAs(resolvedCat);
      if (gated) {
        countsTowardSpending = false;
        exclusionReason = gated.reason;
      }
    } else if (!row.forceCategory && ruled.exclusionReason) {
      categoryId = UNCATEGORIZED_ID;
      countsTowardSpending = false;
      exclusionReason = ruled.exclusionReason;
      categorySource = "none";
      needsReview = true;
    } else {
      categoryId = UNCATEGORIZED_ID;
      categorySource = "none";
      needsReview = true;
    }

    if (row.exclusionReason) {
      exclusionReason = row.exclusionReason;
      countsTowardSpending = false;
    } else if (row.counts === false) {
      countsTowardSpending = false;
    } else if (row.counts === true && !exclusionReason) {
      countsTowardSpending = true;
    }

    const reimbursable = row.reimbursable;
    const partialSplit =
      reimbursable &&
      row.splitExcludedAmount != null &&
      row.splitExcludedAmount > 0 &&
      row.counts !== false &&
      !row.exclusionReason;
    if (reimbursable && !partialSplit) {
      countsTowardSpending = false;
      exclusionReason = exclusionReason ?? "reimbursable";
    }

    if (row.direction === "in" && !row.netRefund) {
      countsTowardSpending = false;
      exclusionReason = exclusionReason ?? "income_credit";
    }

    let amount = roundMoney(Math.abs(row.amount));
    if (row.netRefund) {
      amount = -amount;
      if (
        !row.exclusionReason &&
        row.counts !== false &&
        !categoryCountsAs(resolvedCat)
      ) {
        countsTowardSpending = true;
        exclusionReason = null;
      }
    }

    const hash = dedupeHashSync({
      date: row.date,
      amount,
      description: row.description,
    });

    let cutover: Transaction | undefined;
    if (!existing) {
      cutover = findCutoverMatch({
        dedupeHash: hash,
        date: row.date,
        amount,
        description: row.description,
        account: row.account,
        looseBefore: request.cutoverBefore,
        candidates: context.csvCandidates.filter(
          (c) => !deleted.has(c.id) && !claimedCutover.has(c.id) && c.id !== id
        ),
      });
    }

    const base: Transaction = {
      id,
      date: row.date,
      amount,
      description: row.description,
      categoryId,
      account: row.account,
      countsTowardSpending,
      exclusionReason,
      dedupeHash: hash,
      notes: row.note,
      ...(row.splitExcludedAmount != null
        ? { splitExcludedAmount: row.splitExcludedAmount }
        : {}),
      externalId: row.externalId,
      source,
      ...(row.pending ? { pending: true } : {}),
      ...(needsReview ? { needsReview: true } : {}),
      categorySource,
      ...(reimbursable ? { reimbursable: true } : {}),
      ...(row.account ? { accountLabel: row.account } : {}),
      ...(row.merchant ? { merchant: row.merchant } : {}),
      ...(row.issuerCategory ? { issuerCategory: row.issuerCategory } : {}),
      createdAt:
        existing?.createdAt ??
        pending?.createdAt ??
        cutover?.createdAt ??
        now,
      updatedAt: now,
    };

    let write = base;
    if (existing?.userEdited) {
      write = {
        ...existing,
        pending: row.pending ? true : undefined,
        date: row.date,
        amount,
        categorySource: "user",
        updatedAt: now,
      };
      skippedUserEdited++;
    } else if (pending?.userEdited) {
      write = carryUserEdits(base, pending, askedForReview);
      if (existing || cutover) updated++;
      else inserted++;
    } else if (cutover) {
      // Legacy CSV rows predate userEdited. Keep a category, note, exclusion,
      // split, or reimbursable Sean actually set.
      write = carryUserEdits(base, cutover, askedForReview);
      updated++;
    } else if (existing) {
      updated++;
    } else {
      inserted++;
    }

    const priorOneOff = existing?.oneOff ?? pending?.oneOff;
    if (
      (priorOneOff === true || priorOneOff === false) &&
      write.oneOff !== priorOneOff
    ) {
      write = { ...write, oneOff: priorOneOff, userEdited: true };
    }

    writes.push(write);
    live.set(id, write);

    if (pending && pendingId && pendingId !== id) {
      deleted.add(pendingId);
      live.delete(pendingId);
      replacedPending++;
    }
    if (
      cutover &&
      cutover.id !== id &&
      !existing?.userEdited &&
      !deleted.has(cutover.id)
    ) {
      deleted.add(cutover.id);
      live.delete(cutover.id);
      claimedCutover.add(cutover.id);
    }
  }

  const month = modalMonth(writes.map((t) => t.date));
  const byCategory: Record<string, number> = {};
  const categorySources: CategorySourceCounts = {
    user: 0,
    rule: 0,
    bot: 0,
    none: 0,
  };
  let needsReview = 0;
  for (const t of writes) {
    categorySources[t.categorySource ?? "none"]++;
    if (t.needsReview) needsReview++;
    if (!t.date.startsWith(month)) continue;
    const amt = spendingAmountForTransaction(t);
    if (amt === 0) continue;
    const name =
      !t.categoryId || t.categoryId === UNCATEGORIZED_ID
        ? "Uncategorized"
        : (categories.find((c) => c.id === t.categoryId)?.name ?? "Uncategorized");
    byCategory[name] = roundMoney((byCategory[name] ?? 0) + amt);
  }

  return {
    inserted,
    updated,
    skippedUserEdited,
    replacedPending,
    unknownCategories: unknown,
    needsReview,
    categorySources,
    totals: { byCategory, month },
    writes,
    deleteIds: [...deleted],
    newCategories,
  };
}

export function parseMonth(month: string): { start: string; end: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const mo = Number(match[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(year, mo, 0)).getUTCDate();
  return {
    start: `${match[1]}-${match[2]}-01`,
    end: `${match[1]}-${match[2]}-${String(last).padStart(2, "0")}`,
  };
}

export interface IngestMonthRow {
  id: string;
  externalId: string | null;
  date: string;
  amount: number;
  categoryId: string | null;
  category: string;
  spending: number;
  description: string;
  merchant: string | null;
  account: string | null;
  needsReview: boolean;
  oneOff: boolean;
  categorySource: CategorySource | null;
  notes: string | null;
  pending: boolean;
  userEdited: boolean;
  reimbursable: boolean;
  exclusionReason: ExclusionReason;
  countsTowardSpending: boolean;
}

export function toIngestMonthRow(
  t: Transaction,
  categories: Category[]
): IngestMonthRow {
  const category =
    !t.categoryId || t.categoryId === UNCATEGORIZED_ID
      ? "Uncategorized"
      : (categories.find((c) => c.id === t.categoryId)?.name ?? "Uncategorized");
  const notes = t.notes?.trim() ? t.notes.trim() : null;
  return {
    id: t.id,
    externalId: t.externalId ?? null,
    date: t.date,
    amount: t.amount,
    categoryId: t.categoryId,
    category,
    spending: spendingAmountForTransaction(t),
    description: t.description,
    merchant: t.merchant ?? null,
    account: t.accountLabel || t.account || null,
    needsReview: t.needsReview === true,
    oneOff: t.oneOff === true,
    categorySource: t.categorySource ?? null,
    notes,
    pending: t.pending === true,
    userEdited: t.userEdited === true,
    reimbursable: t.reimbursable === true,
    exclusionReason: t.exclusionReason ?? null,
    countsTowardSpending: t.countsTowardSpending !== false,
  };
}

export function summarizeIngestMonth(
  month: string,
  transactions: Transaction[],
  categories: Category[]
): {
  month: string;
  transactions: IngestMonthRow[];
  totals: { byCategory: Record<string, number>; spending: number };
} {
  const byCategory: Record<string, number> = {};
  let spending = 0;
  const rows: IngestMonthRow[] = transactions.map((t) => {
    const row = toIngestMonthRow(t, categories);
    if (row.spending !== 0) {
      byCategory[row.category] = roundMoney((byCategory[row.category] ?? 0) + row.spending);
      spending = roundMoney(spending + row.spending);
    }
    return row;
  });
  return { month, transactions: rows, totals: { byCategory, spending } };
}

export function ingestResult(plan: IngestPlan): IngestResult {
  return {
    inserted: plan.inserted,
    updated: plan.updated,
    skippedUserEdited: plan.skippedUserEdited,
    replacedPending: plan.replacedPending,
    unknownCategories: plan.unknownCategories,
    needsReview: plan.needsReview,
    categorySources: plan.categorySources,
    totals: plan.totals,
  };
}

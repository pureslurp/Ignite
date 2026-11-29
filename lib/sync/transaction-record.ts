import type {
  CategorySource,
  ExclusionReason,
  Transaction,
  TransactionSource,
} from "@/types";

function dateFromFirestore(dateVal: unknown): string {
  if (
    dateVal &&
    typeof dateVal === "object" &&
    "toDate" in dateVal &&
    typeof (dateVal as { toDate: () => Date }).toDate === "function"
  ) {
    return (dateVal as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  if (typeof dateVal === "string" && dateVal.length >= 10) {
    return dateVal.slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function readExclusion(value: unknown): ExclusionReason {
  if (
    value === "investment" ||
    value === "income_credit" ||
    value === "transfer" ||
    value === "user_excluded" ||
    value === "reimbursable" ||
    value === "card_payment"
  ) {
    return value;
  }
  return null;
}

function readSource(value: unknown): TransactionSource | undefined {
  if (value === "csv" || value === "plaid" || value === "manual") return value;
  return undefined;
}

function readCategorySource(value: unknown): CategorySource | undefined {
  if (value === "user" || value === "rule" || value === "bot" || value === "none") {
    return value;
  }
  return undefined;
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readPositive(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  if (Number.isNaN(n) || n <= 0) return undefined;
  return n;
}

export function txFromDoc(id: string, data: Record<string, unknown>): Transaction {
  const splitExcludedAmount = readPositive(data.splitExcludedAmount);
  const categorySource = readCategorySource(data.categorySource);
  return {
    id,
    date: dateFromFirestore(data.date),
    amount: Number(data.amount ?? 0),
    description: String(data.description ?? ""),
    categoryId: (data.categoryId as string | null) ?? null,
    account: String(data.account ?? ""),
    countsTowardSpending: Boolean(data.countsTowardSpending ?? true),
    exclusionReason: readExclusion(data.exclusionReason),
    originalCsvName: readOptionalString(data.originalCsvName),
    dedupeHash: readOptionalString(data.dedupeHash),
    notes: readOptionalString(data.notes),
    ...(splitExcludedAmount != null ? { splitExcludedAmount } : {}),
    ...(readOptionalString(data.externalId)
      ? { externalId: readOptionalString(data.externalId) }
      : {}),
    ...(readSource(data.source) ? { source: readSource(data.source) } : {}),
    ...(data.pending === true ? { pending: true } : {}),
    ...(data.needsReview === true ? { needsReview: true } : {}),
    ...(data.userEdited === true ? { userEdited: true } : {}),
    ...(data.oneOff === true
      ? { oneOff: true }
      : data.oneOff === false
        ? { oneOff: false }
        : {}),
    ...(categorySource ? { categorySource } : {}),
    ...(data.reimbursable === true ? { reimbursable: true } : {}),
    ...(readOptionalString(data.accountLabel)
      ? { accountLabel: readOptionalString(data.accountLabel) }
      : {}),
    ...(readOptionalString(data.merchant)
      ? { merchant: readOptionalString(data.merchant) }
      : {}),
    ...(readOptionalString(data.issuerCategory)
      ? { issuerCategory: readOptionalString(data.issuerCategory) }
      : {}),
    createdAt: Number(data.createdAt ?? Date.now()),
    updatedAt: Number(data.updatedAt ?? Date.now()),
  };
}

/** Firestore shape shared by the client upsert and the ingest API. */
export function transactionToFirestoreData(t: Transaction): Record<string, unknown> {
  return {
    date: t.date,
    amount: t.amount,
    description: t.description,
    categoryId: t.categoryId,
    account: t.account,
    countsTowardSpending: t.countsTowardSpending,
    exclusionReason: t.exclusionReason,
    originalCsvName: t.originalCsvName ?? null,
    dedupeHash: t.dedupeHash ?? null,
    notes: t.notes?.trim() ? t.notes.trim() : null,
    splitExcludedAmount:
      t.splitExcludedAmount != null && t.splitExcludedAmount > 0
        ? t.splitExcludedAmount
        : null,
    externalId: t.externalId ?? null,
    source: t.source ?? null,
    pending: t.pending === true,
    needsReview: t.needsReview === true,
    userEdited: t.userEdited === true,
    oneOff: t.oneOff === true ? true : t.oneOff === false ? false : null,
    categorySource: t.categorySource ?? null,
    reimbursable: t.reimbursable === true,
    accountLabel: t.accountLabel ?? null,
    merchant: t.merchant ?? null,
    issuerCategory: t.issuerCategory ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

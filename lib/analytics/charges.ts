import { UNCATEGORIZED_ID } from "@/lib/constants";
import {
  spendingAmountForTransaction,
  transactionCountsInTotals,
} from "@/lib/spending-amount";
import type { Category, Transaction } from "@/types";

/** A spending row the analytics modules can total without touching Dexie. */
export interface LedgerCharge {
  id: string;
  date: string;
  /** Counted spending. Zero when the row is excluded, pending, or a wash. */
  amount: number;
  /** Bank amount, used to pair likely duplicates. */
  rawAmount: number;
  oneOff: boolean;
  categoryId: string;
  categoryName: string;
  merchant: string;
  description: string;
  needsReview: boolean;
  excluded: boolean;
  notes: string;
}

export function chargeFromTransaction(
  transaction: Transaction,
  categories: Category[]
): LedgerCharge {
  const category = categories.find((item) => item.id === transaction.categoryId);
  const uncategorized =
    !transaction.categoryId || transaction.categoryId === UNCATEGORIZED_ID;
  return {
    id: transaction.id,
    date: transaction.date,
    amount: spendingAmountForTransaction(transaction),
    rawAmount: transaction.amount,
    oneOff: transaction.oneOff === true,
    categoryId: uncategorized ? "none" : transaction.categoryId!,
    categoryName: uncategorized
      ? "Uncategorized"
      : (category?.name ?? "Uncategorized"),
    merchant: (transaction.merchant || transaction.description || "Unknown").trim(),
    description: transaction.description,
    needsReview: transaction.needsReview === true,
    excluded: !transactionCountsInTotals(transaction),
    notes: transaction.notes?.trim() ?? "",
  };
}

export function normalizeMerchant(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

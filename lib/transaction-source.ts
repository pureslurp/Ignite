import type { Transaction } from "@/types";

function nonempty(value: string | undefined): string {
  return value?.trim() ?? "";
}

/**
 * Text shown in the Transactions Source column.
 * Prefer the ingest account label, then the stored account, then the CSV file
 * name. Empty rows show an em dash.
 */
export function transactionSourceDisplay(
  t: Pick<Transaction, "accountLabel" | "account" | "originalCsvName">
): string {
  return (
    nonempty(t.accountLabel) ||
    nonempty(t.account) ||
    nonempty(t.originalCsvName) ||
    "—"
  );
}

/** Alphabetical compare of the Source column text, case-insensitive. */
export function compareTransactionSource(
  a: Pick<Transaction, "accountLabel" | "account" | "originalCsvName">,
  b: Pick<Transaction, "accountLabel" | "account" | "originalCsvName">
): number {
  return transactionSourceDisplay(a).localeCompare(
    transactionSourceDisplay(b),
    undefined,
    { sensitivity: "base" }
  );
}

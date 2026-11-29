import { describe, expect, it } from "vitest";
import {
  spendingAmountForTransaction,
  transactionCountsInTotals,
} from "@/lib/spending-amount";
import type { Transaction } from "@/types";

function tx(partial: Partial<Transaction>): Transaction {
  return {
    id: "t",
    date: "2026-11-01",
    amount: 10,
    description: "Example",
    categoryId: "bills",
    account: "Chase 5515",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 0,
    updatedAt: 0,
    ...partial,
  };
}

describe("spending totals", () => {
  it("excludes reimbursable, card payments, and pending rows", () => {
    expect(
      spendingAmountForTransaction(
        tx({ exclusionReason: "reimbursable", countsTowardSpending: false, amount: 133.96 })
      )
    ).toBe(0);
    expect(
      transactionCountsInTotals(
        tx({ exclusionReason: "card_payment", countsTowardSpending: false, amount: 696.76 })
      )
    ).toBe(false);
    expect(
      spendingAmountForTransaction(tx({ pending: true, amount: 40 }))
    ).toBe(0);
    expect(spendingAmountForTransaction(tx({ amount: 40 }))).toBe(40);
  });

  it("lets a net refund reduce the category", () => {
    expect(spendingAmountForTransaction(tx({ amount: -18.5 }))).toBe(-18.5);
  });

  it("subtracts a partial reimbursement from an otherwise counted row", () => {
    const row = tx({ amount: 100, splitExcludedAmount: 40, reimbursable: true });
    expect(transactionCountsInTotals(row)).toBe(true);
    expect(spendingAmountForTransaction(row)).toBe(60);
  });
});

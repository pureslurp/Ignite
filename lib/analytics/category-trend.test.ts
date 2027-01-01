import { describe, expect, it } from "vitest";
import { chargeFromTransaction } from "@/lib/analytics/charges";
import {
  categoryMonthTrend,
  fullMonthFromDateRange,
} from "@/lib/analytics/category-trend";
import type { Category, Transaction } from "@/types";

const today = "2026-11-29";

const categories: Category[] = [
  {
    id: "groceries",
    name: "Groceries",
    color: "#22c55e",
    sortOrder: 0,
    countsTowardSpending: true,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: "dining",
    name: "Dining",
    color: "#f97316",
    sortOrder: 1,
    countsTowardSpending: true,
    createdAt: 0,
    updatedAt: 0,
  },
];

function tx(
  partial: Partial<Transaction> & Pick<Transaction, "id" | "date" | "amount">
): Transaction {
  return {
    description: "Market",
    merchant: "Market",
    categoryId: "groceries",
    account: "Checking",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 0,
    updatedAt: 0,
    ...partial,
  };
}

function chargesFrom(rows: Transaction[]) {
  return rows.map((row) => chargeFromTransaction(row, categories));
}

const ledger = chargesFrom([
  tx({ id: "jun", date: "2026-06-04", amount: 40 }),
  tx({ id: "jul", date: "2026-07-04", amount: 50 }),
  tx({ id: "aug", date: "2026-08-04", amount: 60 }),
  tx({ id: "sep", date: "2026-09-04", amount: 70 }),
  tx({ id: "oct", date: "2026-10-04", amount: 80 }),
  tx({ id: "oct-dining", date: "2026-10-08", amount: 25, categoryId: "dining" }),
  tx({ id: "nov", date: "2026-11-10", amount: 90 }),
  tx({ id: "nov-late", date: "2026-11-30", amount: 15 }),
  tx({
    id: "nov-split",
    date: "2026-11-12",
    amount: 100,
    splitExcludedAmount: 40,
    reimbursable: true,
    categoryId: "dining",
  }),
  tx({
    id: "nov-excluded",
    date: "2026-11-14",
    amount: 200,
    countsTowardSpending: false,
    exclusionReason: "user_excluded",
  }),
  tx({
    id: "oct-one-off",
    date: "2026-10-16",
    amount: 8500,
    oneOff: true,
    categoryId: "dining",
  }),
  tx({ id: "may", date: "2026-05-04", amount: 30 }),
]);

describe("full month date range", () => {
  it("accepts a whole calendar month and rejects a partial span", () => {
    expect(fullMonthFromDateRange("2026-11-01", "2026-11-30")).toBe("2026-11");
    expect(fullMonthFromDateRange("2026-02-01", "2026-02-28")).toBe("2026-02");
    expect(fullMonthFromDateRange("2026-11-01", "2026-11-29")).toBeNull();
    expect(fullMonthFromDateRange("2026-10-15", "2026-11-15")).toBeNull();
    expect(fullMonthFromDateRange("", "2026-11-30")).toBeNull();
  });
});

describe("category month trend", () => {
  it("builds six months ending at the filtered month and keeps Overview spending rules", () => {
    const trend = categoryMonthTrend(ledger, "groceries", "2026-11", today, true);
    expect(trend.months.map((entry) => entry.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(trend.months.map((entry) => entry.amount)).toEqual([
      40, 50, 60, 70, 80, 90,
    ]);
    expect(trend.months.at(-1)?.selected).toBe(true);
    expect(trend.months.at(-1)?.partial).toBe(true);
    expect(trend.months.at(-1)?.throughDay).toBe(29);
    expect(trend.current).toBe(90);
    expect(trend.previous).toBe(80);
    expect(trend.deltaVsPrevious.amount).toBe(10);
    // Recent average walks the previous six months: May through October.
    expect(trend.average).toBe(55);
    expect(trend.averageSpan).toBe(6);
  });

  it("nets a split and drops an excluded row from the dining total", () => {
    const hidden = categoryMonthTrend(ledger, "dining", "2026-11", today, true);
    expect(hidden.current).toBe(60);
    const shown = categoryMonthTrend(ledger, "dining", "2026-10", today, false);
    expect(shown.current).toBe(8525);
    const typicalOctober = categoryMonthTrend(
      ledger,
      "dining",
      "2026-10",
      today,
      true
    );
    expect(typicalOctober.current).toBe(25);
  });

  it("leaves a one-off spike out so it does not flatten the other months", () => {
    const hidden = categoryMonthTrend(ledger, "dining", "2026-11", today, true);
    const october = hidden.months.find((entry) => entry.month === "2026-10");
    expect(october?.amount).toBe(25);
    const shown = categoryMonthTrend(ledger, "dining", "2026-11", today, false);
    expect(shown.months.find((entry) => entry.month === "2026-10")?.amount).toBe(
      8525
    );
  });

  it("compares a closed month with the full previous month", () => {
    const trend = categoryMonthTrend(ledger, "groceries", "2026-10", today, true);
    expect(trend.partial).toBe(false);
    expect(trend.throughDay).toBeNull();
    expect(trend.current).toBe(80);
    expect(trend.previous).toBe(70);
    expect(trend.months.every((entry) => !entry.partial)).toBe(true);
  });

  it("treats a previous month with no counted charges as missing", () => {
    const sparse = chargesFrom([
      tx({ id: "nov-only", date: "2026-11-03", amount: 44 }),
    ]);
    const trend = categoryMonthTrend(sparse, "groceries", "2026-11", today, true);
    expect(trend.previous).toBeNull();
    expect(trend.deltaVsPrevious.label).toBe("—");
    expect(trend.average).toBeNull();
  });
});

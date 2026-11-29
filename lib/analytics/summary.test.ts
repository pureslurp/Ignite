import { describe, expect, it } from "vitest";
import { summaryFromTransactions } from "@/lib/analytics/summary";
import { summarizeIngestMonth } from "@/lib/ingest/plan";
import type { Category, Transaction } from "@/types";

function category(id: string, name: string): Category {
  return {
    id,
    name,
    color: "#22c55e",
    sortOrder: 1,
    countsTowardSpending: true,
    createdAt: 0,
    updatedAt: 0,
  };
}

function tx(partial: Partial<Transaction> & Pick<Transaction, "id">): Transaction {
  return {
    date: "2026-10-02",
    amount: 10,
    description: "Example",
    categoryId: "groceries",
    account: "Harbor Checking",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

const categories = [
  category("groceries", "Groceries"),
  category("vehicles", "Vehicles"),
];

describe("ingest summary", () => {
  const transactions = [
    tx({
      id: "g1",
      date: "2026-09-03",
      amount: 40,
      merchant: "Harbor Market",
      description: "Harbor Market",
      categorySource: "rule",
    }),
    tx({
      id: "v1",
      date: "2026-10-16",
      amount: 10_000,
      merchant: "Atlas Motors",
      description: "Atlas Motors lease",
      categoryId: "vehicles",
      oneOff: true,
      userEdited: true,
      accountLabel: "North Card",
    }),
    tx({
      id: "g2",
      date: "2026-10-20",
      amount: 25,
      merchant: "Harbor Market",
      description: "Harbor Market",
    }),
    tx({
      id: "pending",
      date: "2026-10-21",
      amount: 15,
      pending: true,
      merchant: "Pending Shop",
    }),
  ];

  it("splits typical spending from one-offs and rolls merchants up", () => {
    const summary = summaryFromTransactions(
      transactions,
      categories,
      { from: "2026-09", to: "2026-10" },
      "2026-11-29"
    );
    expect(summary.total).toBe(10_065);
    expect(summary.typical).toBe(65);
    expect(summary.oneOff).toBe(10_000);
    expect(summary.byMonth["2026-10"]?.byCategory.Vehicles).toEqual({
      total: 10_000,
      typical: 0,
    });
    expect(summary.byMonth["2026-10"]?.byCategory.Groceries).toEqual({
      total: 25,
      typical: 25,
    });
    expect(summary.byMonth["2026-09"]?.typical).toBe(40);
    const market = summary.merchants.find((row) => row.merchant === "Harbor Market");
    expect(market?.total).toBe(65);
    expect(market?.byMonth["2026-09"]?.total).toBe(40);
    expect(summary.merchants.some((row) => row.merchant === "Pending Shop")).toBe(
      false
    );
  });

  it("returns the extra transaction fields the overview needs", () => {
    const month = summarizeIngestMonth("2026-10", transactions, categories);
    const buyout = month.transactions.find((row) => row.id === "v1");
    expect(buyout).toMatchObject({
      description: "Atlas Motors lease",
      merchant: "Atlas Motors",
      account: "North Card",
      needsReview: false,
      oneOff: true,
      categorySource: null,
      spending: 10_000,
      category: "Vehicles",
    });
  });
});

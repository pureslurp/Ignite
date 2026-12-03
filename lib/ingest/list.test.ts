import { describe, expect, it } from "vitest";
import { summarizeIngestMonth } from "@/lib/ingest/plan";
import {
  INGEST_LIST_CAP,
  parseIngestListQuery,
  presentIngestList,
  type ResolvedIngestList,
} from "@/lib/ingest/list";
import type { Category, Transaction } from "@/types";

function shown(
  query: ResolvedIngestList,
  transactions: Transaction[],
  categories: Category[]
) {
  const listed = presentIngestList(query, transactions, categories);
  if (!listed.ok) throw new Error(listed.error);
  return listed.value;
}

const categories: Category[] = [
  {
    id: "groceries",
    name: "Groceries",
    color: "#22c55e",
    sortOrder: 0,
    countsTowardSpending: true,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "tickets",
    name: "Tickets",
    color: "#0ea5e9",
    sortOrder: 1,
    countsTowardSpending: true,
    createdAt: 1,
    updatedAt: 1,
  },
];

function tx(partial: Partial<Transaction> & Pick<Transaction, "id" | "date" | "amount">): Transaction {
  return {
    description: "",
    categoryId: "groceries",
    account: "Chase",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

describe("summarizeIngestMonth", () => {
  it("keeps notes and the other additive fields", () => {
    const month = summarizeIngestMonth(
      "2026-11",
      [
        tx({
          id: "seat",
          date: "2026-11-02",
          amount: 40,
          description: "SeatGeek",
          merchant: "SeatGeek",
          notes: "Glazers",
          categoryId: "tickets",
          pending: true,
          userEdited: true,
          reimbursable: true,
          exclusionReason: "reimbursable",
          countsTowardSpending: false,
          needsReview: true,
          oneOff: true,
          categorySource: "user",
          externalId: "ext-seat",
          accountLabel: "Chase 5515",
        }),
      ],
      categories
    );
    expect(month.transactions[0]).toEqual({
      id: "seat",
      externalId: "ext-seat",
      date: "2026-11-02",
      amount: 40,
      categoryId: "tickets",
      category: "Tickets",
      spending: 0,
      description: "SeatGeek",
      merchant: "SeatGeek",
      account: "Chase 5515",
      needsReview: true,
      oneOff: true,
      categorySource: "user",
      notes: "Glazers",
      pending: true,
      userEdited: true,
      reimbursable: true,
      exclusionReason: "reimbursable",
      countsTowardSpending: false,
    });
  });
});

describe("ingest list filters", () => {
  const rows = [
    tx({
      id: "a",
      date: "2026-11-02",
      amount: 10,
      description: "Market",
      merchant: "Harbor",
      notes: "weekly",
      categoryId: "groceries",
    }),
    tx({
      id: "b",
      date: "2026-11-18",
      amount: 40,
      description: "SeatGeek",
      merchant: "SeatGeek",
      notes: "Glazers show",
      categoryId: "tickets",
      needsReview: true,
      account: "Amex",
    }),
    tx({
      id: "c",
      date: "2026-12-01",
      amount: 5,
      description: "Canva",
      merchant: "Canva",
      notes: "subscription",
      categoryId: "groceries",
    }),
  ];

  it("requires a month or a date range and keeps a bad month as 400-shaped", () => {
    expect(parseIngestListQuery({}).ok).toBe(false);
    expect(parseIngestListQuery({ month: "2026-13" })).toEqual({
      ok: false,
      error: "month must be YYYY-MM",
    });
    expect(parseIngestListQuery({ from: "2026-11-01" }).ok).toBe(false);
    expect(parseIngestListQuery({ month: "2026-11", from: "2026-11-01" }).ok).toBe(
      false
    );
    expect(parseIngestListQuery({ from: "2026-11-31", to: "2026-12-01" }).ok).toBe(
      false
    );
  });

  it("filters by month, date range, category name or id, needsReview, and q", () => {
    const month = parseIngestListQuery({ month: "2026-11" });
    if (!month.ok) throw new Error(month.error);
    const listed = shown(month.value, rows, categories);
    expect(listed.month).toBe("2026-11");
    expect(listed.from).toBe("2026-11-01");
    expect(listed.to).toBe("2026-11-30");
    expect(listed.transactions.map((row) => row.id)).toEqual(["a", "b"]);
    expect(listed.totals.spending).toBe(50);
    expect(listed.truncated).toBe(false);
    expect(listed.transactions[0]?.notes).toBe("weekly");

    const range = parseIngestListQuery({ from: "2026-11-10", to: "2026-12-01" });
    if (!range.ok) throw new Error(range.error);
    expect(shown(range.value, rows, categories).transactions.map((row) => row.id)).toEqual([
      "b",
      "c",
    ]);
    expect(shown(range.value, rows, categories).month).toBeUndefined();

    const byName = parseIngestListQuery({ month: "2026-11", category: "tickets" });
    const byId = parseIngestListQuery({ month: "2026-11", category: "Tickets" });
    if (!byName.ok || !byId.ok) throw new Error("category filter");
    expect(shown(byName.value, rows, categories).transactions.map((row) => row.id)).toEqual([
      "b",
    ]);
    expect(shown(byId.value, rows, categories).transactions.map((row) => row.id)).toEqual([
      "b",
    ]);

    const review = parseIngestListQuery({ month: "2026-11", needsReview: "false" });
    if (!review.ok) throw new Error(review.error);
    expect(shown(review.value, rows, categories).transactions.map((row) => row.id)).toEqual([
      "a",
    ]);

    for (const q of ["glazers", "SEATGEEK", "amex"]) {
      const parsed = parseIngestListQuery({ month: "2026-11", q });
      if (!parsed.ok) throw new Error(parsed.error);
      expect(shown(parsed.value, rows, categories).transactions.map((row) => row.id)).toEqual([
        "b",
      ]);
    }

    const unknown = parseIngestListQuery({ month: "2026-11", category: "Not a category" });
    if (!unknown.ok) throw new Error(unknown.error);
    expect(presentIngestList(unknown.value, rows, categories)).toEqual({
      ok: false,
      error: "Unknown category",
    });
    const none = parseIngestListQuery({ month: "2026-11", category: "groceries", q: "no-such-note" });
    if (!none.ok) throw new Error(none.error);
    const empty = presentIngestList(none.value, rows, categories);
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.value.transactions).toEqual([]);
  });

  it("sets truncated and still totals every matching row", () => {
    const many = Array.from({ length: INGEST_LIST_CAP + 1 }, (_, i) =>
      tx({
        id: `r${String(i).padStart(4, "0")}`,
        date: "2026-11-02",
        amount: 1,
      })
    );
    const parsed = parseIngestListQuery({ month: "2026-11" });
    if (!parsed.ok) throw new Error(parsed.error);
    const listed = shown(parsed.value, many, categories);
    expect(listed.truncated).toBe(true);
    expect(listed.transactions).toHaveLength(INGEST_LIST_CAP);
    expect(listed.totals.spending).toBe(INGEST_LIST_CAP + 1);
  });
});

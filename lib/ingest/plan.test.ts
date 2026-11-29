import { describe, expect, it } from "vitest";
import { authorizeIngest } from "@/lib/ingest/auth";
import { dedupeHashSync, ingestDocId } from "@/lib/ingest/ids";
import {
  parseIngestRequest,
  planIngest,
  type IngestContext,
  type IngestRow,
} from "@/lib/ingest/plan";
import type { Category, ImportRule, Transaction } from "@/types";

function cat(id: string, name: string, counts = true): Category {
  return {
    id,
    name,
    color: "#000",
    sortOrder: 1,
    countsTowardSpending: counts,
    createdAt: 0,
    updatedAt: 0,
  };
}

const categories = [
  cat("groceries", "Groceries"),
  cat("dining", "Dining"),
  cat("bills", "Bills"),
  cat("transfer", "Transfer", false),
];

function context(extra?: Partial<IngestContext>): IngestContext {
  return {
    categories,
    rules: [],
    issuerMap: {},
    existing: [],
    csvCandidates: [],
    ...extra,
  };
}

function row(partial: Partial<IngestRow> & Pick<IngestRow, "externalId">): IngestRow {
  return {
    account: "Chase 5515",
    date: "2026-11-02",
    amount: 20,
    direction: "out",
    description: "EXAMPLE STORE",
    pending: false,
    exclusionReason: null,
    reimbursable: false,
    netRefund: false,
    needsReview: false,
    forceCategory: false,
    ...partial,
  };
}

function stored(partial: Partial<Transaction> & Pick<Transaction, "id">): Transaction {
  return {
    date: "2026-11-02",
    amount: 20,
    description: "EXAMPLE STORE",
    categoryId: "groceries",
    account: "Chase 5515",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

describe("ingest plan", () => {
  it("inserts once and updates on a second post", () => {
    const request = {
      source: "plaid",
      dryRun: true,
      createMissingCategories: false,
      transactions: [row({ externalId: "plaid:1", category: "Bills", amount: 95 })],
    };
    const first = planIngest(request, context(), { now: 10 });
    expect(first.inserted).toBe(1);
    expect(first.updated).toBe(0);
    expect(first.writes).toHaveLength(1);
    expect(first.writes[0]!.externalId).toBe("plaid:1");
    expect(first.writes[0]!.id).toBe(ingestDocId("plaid", "plaid:1"));
    expect(first.totals.byCategory.Bills).toBe(95);
    expect(first.totals.month).toBe("2026-11");

    const second = planIngest(request, context({ existing: first.writes }), { now: 11 });
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(1);
    expect(second.writes).toHaveLength(1);
    expect(second.writes[0]!.id).toBe(first.writes[0]!.id);
  });

  it("keeps an explicit one-off flag across a re-ingest", () => {
    const id = ingestDocId("plaid", "plaid:buyout");
    const existing = stored({
      id,
      externalId: "plaid:buyout",
      source: "plaid",
      categoryId: "dining",
      userEdited: true,
      oneOff: true,
      amount: 10_000,
      description: "ATLAS MOTORS",
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "plaid:buyout",
            category: "Groceries",
            amount: 10_000,
            description: "ATLAS MOTORS",
            date: "2026-10-16",
          }),
        ],
      },
      context({ existing: [existing] })
    );
    expect(plan.skippedUserEdited).toBe(1);
    expect(plan.writes[0]!.oneOff).toBe(true);
    expect(plan.writes[0]!.categoryId).toBe("dining");
    expect(plan.writes[0]!.userEdited).toBe(true);
  });

  it("carries a one-off flag from a pending row onto the posted row", () => {
    const pendingId = ingestDocId("plaid", "plaid:pending-oneoff");
    const pending = stored({
      id: pendingId,
      externalId: "plaid:pending-oneoff",
      source: "plaid",
      pending: true,
      userEdited: true,
      oneOff: true,
      categoryId: "uncategorized",
      amount: 8500,
      description: "ATLAS MOTORS",
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "plaid:posted-oneoff",
            replacesExternalId: "plaid:pending-oneoff",
            category: "Groceries",
            amount: 8500,
            description: "ATLAS MOTORS",
            pending: false,
          }),
        ],
      },
      context({ existing: [pending] })
    );
    expect(plan.writes[0]!.oneOff).toBe(true);
    expect(plan.writes[0]!.userEdited).toBe(true);
    expect(plan.deleteIds).toEqual([pendingId]);
  });

  it("does not clobber category, notes, exclusion, or split after a user edit", () => {
    const id = ingestDocId("plaid", "plaid:1");
    const existing = stored({
      id,
      externalId: "plaid:1",
      source: "plaid",
      categoryId: "dining",
      notes: "Sean: team dinner",
      exclusionReason: "user_excluded",
      countsTowardSpending: false,
      splitExcludedAmount: 5,
      userEdited: true,
      amount: 20,
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "plaid:1",
            category: "Groceries",
            amount: 22,
            note: "bot note",
            date: "2026-11-03",
          }),
        ],
      },
      context({ existing: [existing] })
    );
    expect(plan.inserted).toBe(0);
    expect(plan.skippedUserEdited).toBe(1);
    expect(plan.updated).toBe(0);
    const write = plan.writes[0]!;
    expect(write.categoryId).toBe("dining");
    expect(write.notes).toBe("Sean: team dinner");
    expect(write.exclusionReason).toBe("user_excluded");
    expect(write.splitExcludedAmount).toBe(5);
    expect(write.countsTowardSpending).toBe(false);
    expect(write.amount).toBe(22);
    expect(write.date).toBe("2026-11-03");
    expect(plan.totals.byCategory.Groceries).toBeUndefined();
  });

  it("replaces a pending row and carries user edits onto the posted row", () => {
    const pendingId = ingestDocId("plaid", "plaid:pending");
    const pending = stored({
      id: pendingId,
      externalId: "plaid:pending",
      source: "plaid",
      pending: true,
      userEdited: true,
      categoryId: "dining",
      notes: "keep me",
      amount: 40,
      description: "EXAMPLE CAFE",
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "plaid:posted",
            replacesExternalId: "plaid:pending",
            category: "Groceries",
            amount: 40,
            description: "EXAMPLE CAFE",
            pending: false,
          }),
        ],
      },
      context({ existing: [pending] })
    );
    expect(plan.inserted).toBe(1);
    expect(plan.replacedPending).toBe(1);
    expect(plan.deleteIds).toEqual([pendingId]);
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]!.id).not.toBe(pendingId);
    expect(plan.writes[0]!.externalId).toBe("plaid:posted");
    expect(plan.writes[0]!.pending).toBeUndefined();
    expect(plan.writes[0]!.categoryId).toBe("dining");
    expect(plan.writes[0]!.notes).toBe("keep me");
    expect(plan.writes[0]!.userEdited).toBe(true);
    expect(plan.totals.byCategory.Dining).toBe(40);
  });

  it("lists unknown categories and flags uncertain rows for review", () => {
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "plaid:venmo",
            description: "VENMO PAYMENT",
            amount: 25,
            confidence: "uncertain",
          }),
          row({
            externalId: "plaid:trip",
            category: "Travel",
            amount: 80,
            confidence: "rule",
          }),
          row({
            externalId: "plaid:known",
            category: "bills",
            amount: 10,
            confidence: "uncertain",
          }),
        ],
      },
      context()
    );
    expect(plan.unknownCategories).toEqual(["Travel"]);
    expect(plan.needsReview).toBe(2);
    expect(plan.writes[0]!.categoryId).toBe("uncategorized");
    expect(plan.writes[0]!.needsReview).toBe(true);
    expect(plan.writes[2]!.categoryId).toBe("bills");
    expect(plan.writes[2]!.needsReview).toBe(true);
    expect(plan.totals.byCategory.Uncategorized).toBe(105);
    expect(plan.totals.byCategory.Bills).toBe(10);
  });

  it("can create a missing category when asked", () => {
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: true,
        transactions: [row({ externalId: "plaid:1", category: "Travel", amount: 15 })],
      },
      context(),
      { createId: () => "cat-travel" }
    );
    expect(plan.unknownCategories).toEqual([]);
    expect(plan.newCategories.map((c) => c.name)).toEqual(["Travel"]);
    expect(plan.writes[0]!.categoryId).toBe("cat-travel");
    expect(plan.totals.byCategory.Travel).toBe(15);
  });

  it("excludes card payments, reimbursables, credits, and pending from totals", () => {
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        transactions: [
          row({ externalId: "a", category: "Bills", amount: 50 }),
          row({
            externalId: "b",
            amount: 696.76,
            counts: false,
            exclusionReason: "card_payment",
            description: "CARD PAYMENT",
          }),
          row({
            externalId: "c",
            amount: 133.96,
            reimbursable: true,
            description: "HOTEL EXAMPLE",
          }),
          row({
            externalId: "d",
            amount: 1000,
            direction: "in",
            description: "PAYROLL",
          }),
          row({
            externalId: "e",
            amount: 12,
            pending: true,
            category: "Dining",
          }),
          row({
            externalId: "f",
            amount: 8,
            direction: "in",
            netRefund: true,
            category: "Dining",
            description: "DINING REFUND",
          }),
        ],
      },
      context()
    );
    expect(plan.totals.byCategory).toEqual({ Bills: 50, Dining: -8 });
    expect(plan.writes.find((t) => t.externalId === "b")!.exclusionReason).toBe(
      "card_payment"
    );
    expect(plan.writes.find((t) => t.externalId === "c")!.exclusionReason).toBe(
      "reimbursable"
    );
    expect(plan.writes.find((t) => t.externalId === "d")!.exclusionReason).toBe(
      "income_credit"
    );
    expect(plan.writes.find((t) => t.externalId === "e")!.pending).toBe(true);
    expect(plan.writes.find((t) => t.externalId === "f")!.amount).toBe(-8);
  });

  it("lets an import rule beat the bot unless forceCategory or a user edit", () => {
    const rules: ImportRule[] = [
      {
        id: "r1",
        priority: 0,
        pattern: "kroger",
        matchType: "contains",
        action: { type: "set_category", categoryId: "groceries" },
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: "r2",
        priority: 1,
        pattern: "automatic payment",
        matchType: "contains",
        action: { type: "set_category", categoryId: "transfer" },
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    const editedId = ingestDocId("plaid", "edited");
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "rule-beats-bot",
            description: "KROGER #12",
            category: "Dining",
            amount: 30,
          }),
          row({
            externalId: "forced",
            description: "KROGER #12",
            category: "Dining",
            amount: 5,
            forceCategory: true,
          }),
          row({
            externalId: "none",
            description: "SOMETHING ELSE",
            amount: 7,
          }),
          row({
            externalId: "edited",
            description: "KROGER #9",
            category: "Groceries",
            amount: 11,
          }),
          row({
            externalId: "xfer",
            description: "AUTOMATIC PAYMENT",
            category: "Bills",
            amount: 100,
          }),
        ],
      },
      context({
        rules,
        existing: [
          stored({
            id: editedId,
            externalId: "edited",
            source: "plaid",
            categoryId: "dining",
            userEdited: true,
            description: "KROGER #9",
            amount: 11,
          }),
        ],
      })
    );
    const byExternal = (id: string) =>
      plan.writes.find((t) => t.externalId === id)!;
    expect(byExternal("rule-beats-bot").categoryId).toBe("groceries");
    expect(byExternal("rule-beats-bot").categorySource).toBe("rule");
    expect(byExternal("forced").categoryId).toBe("dining");
    expect(byExternal("forced").categorySource).toBe("bot");
    expect(byExternal("none").categoryId).toBe("uncategorized");
    expect(byExternal("none").needsReview).toBe(true);
    expect(byExternal("none").categorySource).toBe("none");
    expect(byExternal("edited").categoryId).toBe("dining");
    expect(byExternal("edited").categorySource).toBe("user");
    expect(plan.skippedUserEdited).toBe(1);
    expect(byExternal("xfer").categoryId).toBe("transfer");
    expect(byExternal("xfer").exclusionReason).toBe("transfer");
    expect(byExternal("xfer").countsTowardSpending).toBe(false);
    expect(byExternal("xfer").categorySource).toBe("rule");
    expect(plan.needsReview).toBe(1);
    expect(plan.totals.byCategory.Bills).toBeUndefined();
    expect(plan.categorySources).toEqual({
      user: 1,
      rule: 2,
      bot: 1,
      none: 1,
    });
  });

  it("adopts a prior CSV row with the same dedupe hash instead of inserting", () => {
    const incoming = row({
      externalId: "plaid:1",
      description: "EXAMPLE STORE",
      amount: 20,
      date: "2026-11-02",
    });
    const hash = dedupeHashSync({
      date: incoming.date,
      amount: incoming.amount,
      description: incoming.description,
    });
    const csv = stored({
      id: "csv-row",
      dedupeHash: hash,
      originalCsvName: "Chase5515_Activity.csv",
      account: "Chase5515_Activity.csv",
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [incoming],
      },
      context({ csvCandidates: [csv] })
    );
    expect(plan.inserted).toBe(0);
    expect(plan.updated).toBe(1);
    expect(plan.deleteIds).toEqual(["csv-row"]);
    expect(plan.writes[0]!.externalId).toBe("plaid:1");
    expect(plan.writes[0]!.categoryId).toBe("groceries");
    expect(plan.writes[0]!.userEdited).toBe(true);
  });

  it("keeps a legacy CSV category and note that has no userEdited flag", () => {
    const incoming = row({
      externalId: "plaid:venue",
      description: "EXAMPLE VENUE",
      amount: 50,
      date: "2026-10-02",
      category: "Uncategorized",
    });
    const hash = dedupeHashSync({
      date: incoming.date,
      amount: incoming.amount,
      description: incoming.description,
    });
    const csv = stored({
      id: "csv-weddings",
      dedupeHash: hash,
      date: "2026-10-02",
      amount: 50,
      description: "EXAMPLE VENUE",
      categoryId: "weddings",
      notes: "Sav's cousin",
      account: "Chase5515_Activity.csv",
      countsTowardSpending: true,
      exclusionReason: null,
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [incoming],
      },
      context({
        categories: [...categories, cat("weddings", "Weddings")],
        csvCandidates: [csv],
      })
    );
    expect(plan.deleteIds).toEqual(["csv-weddings"]);
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]!.categoryId).toBe("weddings");
    expect(plan.writes[0]!.notes).toBe("Sav's cousin");
    expect(plan.writes[0]!.userEdited).toBe(true);
    expect(plan.writes[0]!.exclusionReason).toBeNull();
    expect(plan.totals.byCategory.Weddings).toBe(50);
    expect(plan.totals.byCategory.Uncategorized).toBeUndefined();
  });

  it("loose-matches one CSV overlap row by account, amount, and description", () => {
    const csv = stored({
      id: "csv-loose",
      date: "2026-11-01",
      amount: 52.03,
      description: "KROGER #743",
      account: "Chase5515_Activity_20261002.csv",
      dedupeHash: "not-the-same",
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        cutoverBefore: "2026-11-03",
        transactions: [
          row({
            externalId: "plaid:kroger",
            date: "2026-11-02",
            amount: 52.03,
            description: "Kroger",
            account: "Chase 5515",
            category: "Groceries",
          }),
        ],
      },
      context({ csvCandidates: [csv] })
    );
    expect(plan.updated).toBe(1);
    expect(plan.inserted).toBe(0);
    expect(plan.deleteIds).toEqual(["csv-loose"]);
    expect(plan.writes[0]!.categoryId).toBe("groceries");
    expect(plan.writes[0]!.userEdited).toBe(true);
  });

  it("does not loose-match two real purchases unless cutoverBefore covers the CSV row", () => {
    const csv = stored({
      id: "csv-starbucks",
      date: "2026-11-01",
      amount: 12.5,
      description: "STARBUCKS STORE 1",
      account: "Chase 5515",
      dedupeHash: "different",
    });
    const incoming = row({
      externalId: "plaid:starbucks",
      date: "2026-11-03",
      amount: 12.5,
      description: "Starbucks",
      account: "Chase 5515",
      category: "Dining",
    });
    const withoutFlag = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        transactions: [incoming],
      },
      context({ csvCandidates: [csv] })
    );
    expect(withoutFlag.inserted).toBe(1);
    expect(withoutFlag.deleteIds).toEqual([]);
    expect(withoutFlag.writes[0]!.categoryId).toBe("dining");

    const tooEarly = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        cutoverBefore: "2026-11-01",
        transactions: [incoming],
      },
      context({ csvCandidates: [csv] })
    );
    expect(tooEarly.inserted).toBe(1);
    expect(tooEarly.deleteIds).toEqual([]);

    const duringCutover = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        cutoverBefore: "2026-11-02",
        transactions: [incoming],
      },
      context({ csvCandidates: [csv] })
    );
    expect(duringCutover.updated).toBe(1);
    expect(duringCutover.deleteIds).toEqual(["csv-starbucks"]);
    expect(duringCutover.writes[0]!.categoryId).toBe("groceries");
    expect(duringCutover.writes[0]!.userEdited).toBe(true);
  });

  it("flags an explicit needsReview without dropping the category", () => {
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        transactions: [
          row({
            externalId: "plaid:venmo",
            category: "Bills",
            confidence: "rule",
            needsReview: true,
            amount: 40,
            description: "VENMO",
          }),
        ],
      },
      context()
    );
    expect(plan.needsReview).toBe(1);
    expect(plan.writes[0]!.categoryId).toBe("bills");
    expect(plan.writes[0]!.needsReview).toBe(true);
    expect(plan.totals.byCategory.Bills).toBe(40);
  });

  it("matches a Capital One filename to a Capital One 4436 label during cutover", () => {
    const csv = stored({
      id: "csv-sheetz",
      date: "2026-10-02",
      amount: 116.08,
      description: "SHEETZ",
      account: "CapOne_2026-10-02_transaction_download.csv",
      dedupeHash: "not-plaid",
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: true,
        createMissingCategories: false,
        cutoverBefore: "2026-10-03",
        transactions: [
          row({
            externalId: "plaid:sheetz",
            date: "2026-10-02",
            amount: 116.08,
            description: "Sheetz",
            account: "Capital One 4436",
            category: "Gas",
          }),
        ],
      },
      context({
        categories: [...categories, cat("gas", "Gas")],
        csvCandidates: [csv],
      })
    );
    expect(plan.updated).toBe(1);
    expect(plan.deleteIds).toEqual(["csv-sheetz"]);
    expect(plan.writes[0]!.userEdited).toBe(true);
  });

  it("does not copy an empty legacy category over Dining, and keeps needsReview", () => {
    const incoming = row({
      externalId: "plaid:dining",
      description: "EXAMPLE CAFE",
      amount: 18,
      date: "2026-11-04",
      category: "Dining",
      needsReview: true,
    });
    const hash = dedupeHashSync({
      date: incoming.date,
      amount: incoming.amount,
      description: incoming.description,
    });
    const blank = stored({
      id: "csv-blank",
      dedupeHash: hash,
      date: "2026-11-04",
      amount: 18,
      description: "EXAMPLE CAFE",
      categoryId: null,
      notes: "   ",
      exclusionReason: null,
      countsTowardSpending: true,
    });
    const plan = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [incoming],
      },
      context({ csvCandidates: [blank] })
    );
    expect(plan.deleteIds).toEqual(["csv-blank"]);
    expect(plan.writes[0]!.categoryId).toBe("dining");
    expect(plan.writes[0]!.categorySource).toBe("bot");
    expect(plan.writes[0]!.userEdited).toBeUndefined();
    expect(plan.writes[0]!.needsReview).toBe(true);
    expect(plan.needsReview).toBe(1);
    expect(plan.totals.byCategory.Dining).toBe(18);
    expect(plan.totals.byCategory.Uncategorized).toBeUndefined();

    const uncategorized = stored({
      ...blank,
      id: "csv-uncat",
      categoryId: "uncategorized",
    });
    const stillDining = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [incoming],
      },
      context({ csvCandidates: [uncategorized] })
    );
    expect(stillDining.writes[0]!.categoryId).toBe("dining");
    expect(stillDining.writes[0]!.userEdited).toBeUndefined();
    expect(stillDining.needsReview).toBe(1);

    const noted = stored({
      ...blank,
      id: "csv-note",
      notes: "keep",
    });
    const withNote = planIngest(
      {
        source: "plaid",
        dryRun: false,
        createMissingCategories: false,
        transactions: [incoming],
      },
      context({ csvCandidates: [noted] })
    );
    expect(withNote.writes[0]!.categoryId).toBe("dining");
    expect(withNote.writes[0]!.notes).toBe("keep");
    expect(withNote.writes[0]!.userEdited).toBe(true);
    expect(withNote.writes[0]!.needsReview).toBe(true);
    expect(withNote.writes[0]!.categorySource).toBe("bot");
  });
});

describe("ingest request parsing", () => {
  it("rejects an oversized batch with 413", () => {
    const transactions = Array.from({ length: 501 }, (_, i) => ({
      externalId: `id-${i}`,
      date: "2026-11-01",
      amount: 1,
      description: "X",
    }));
    const parsed = parseIngestRequest({ transactions });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.status).toBe(413);
  });

  it("rejects a bad cutoverBefore date", () => {
    const parsed = parseIngestRequest({
      cutoverBefore: "October",
      transactions: [],
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.status).toBe(400);
  });

  it("rejects a blank account", () => {
    const blank = parseIngestRequest({
      transactions: [
        {
          externalId: "x",
          date: "2026-11-01",
          amount: 1,
          description: "X",
          account: "   ",
        },
      ],
    });
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.status).toBe(400);

    const missing = parseIngestRequest({
      transactions: [{ externalId: "x", date: "2026-11-01", amount: 1, description: "X" }],
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(400);
  });

  it("rejects a missing external id", () => {
    const parsed = parseIngestRequest({
      transactions: [{ date: "2026-11-01", amount: 1, description: "X" }],
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.status).toBe(400);
  });
});

describe("ingest auth", () => {
  it("returns 503 when the env is unset and 401 for a bad token", () => {
    expect(authorizeIngest("Bearer secret", { token: null, uid: null }).ok).toBe(
      false
    );
    const unset = authorizeIngest(null, { token: null, uid: "user" });
    expect(unset.ok).toBe(false);
    if (!unset.ok) expect(unset.status).toBe(503);

    const bad = authorizeIngest("Bearer nope", {
      token: "correct-token",
      uid: "user-1",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.status).toBe(401);

    const good = authorizeIngest("Bearer correct-token", {
      token: "correct-token",
      uid: "user-1",
    });
    expect(good).toEqual({ ok: true, uid: "user-1" });
  });
});

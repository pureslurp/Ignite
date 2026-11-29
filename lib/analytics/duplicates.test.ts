import { describe, expect, it } from "vitest";
import type { LedgerCharge } from "@/lib/analytics/charges";
import { findLikelyDuplicates } from "@/lib/analytics/duplicates";

function charge(
  partial: Partial<LedgerCharge> & Pick<LedgerCharge, "id" | "date" | "amount">
): LedgerCharge {
  return {
    rawAmount: partial.rawAmount ?? partial.amount,
    oneOff: false,
    categoryId: "gas",
    categoryName: "Gas & Charging",
    merchant: "Fuel Stop",
    description: "Fuel Stop",
    needsReview: false,
    excluded: false,
    notes: "",
    ...partial,
  };
}

describe("likely duplicates", () => {
  it("flags a pair only when one copy is already excluded or counts as zero", () => {
    const counted = charge({ id: "a", date: "2026-09-28", amount: 86.4 });
    const excluded = charge({
      id: "b",
      date: "2026-10-01",
      amount: 0,
      rawAmount: 86.4,
      excluded: true,
    });
    const bothCounted = findLikelyDuplicates([
      counted,
      charge({ id: "c", date: "2026-09-30", amount: 86.4 }),
    ]);
    expect(bothCounted).toEqual([]);

    const pair = findLikelyDuplicates([counted, excluded]);
    expect(pair).toHaveLength(1);
    expect(pair[0]).toMatchObject({
      id: "b",
      matchId: "a",
      date: "2026-10-01",
      matchDate: "2026-09-28",
      amount: 86.4,
    });

    const zeroCopy = findLikelyDuplicates([
      counted,
      charge({ id: "z", date: "2026-09-29", amount: 0, rawAmount: 86.4 }),
    ]);
    expect(zeroCopy.map((item) => item.id)).toEqual(["z"]);

    const bothQuiet = findLikelyDuplicates([
      excluded,
      charge({
        id: "d",
        date: "2026-10-02",
        amount: 0,
        rawAmount: 86.4,
        excluded: true,
      }),
    ]);
    expect(bothQuiet).toEqual([]);
  });

  it("ignores the same merchant once the charges are more than four days apart", () => {
    const found = findLikelyDuplicates([
      charge({ id: "a", date: "2026-09-01", amount: 40 }),
      charge({
        id: "b",
        date: "2026-09-06",
        amount: 0,
        rawAmount: 40,
        excluded: true,
      }),
    ]);
    expect(found).toEqual([]);
  });
});

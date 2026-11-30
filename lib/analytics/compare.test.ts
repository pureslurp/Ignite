import { describe, expect, it } from "vitest";
import type { LedgerCharge } from "@/lib/analytics/charges";
import {
  categoryAverage,
  categoryAverageResult,
  categoryDeltas,
  compareTypicalMonth,
  gaugeFillPercent,
  oneOffTotal,
  sumCharges,
} from "@/lib/analytics/compare";
import { partialCutoff } from "@/lib/analytics/months";

function charge(partial: Partial<LedgerCharge> & Pick<LedgerCharge, "id" | "date" | "amount">): LedgerCharge {
  return {
    rawAmount: partial.amount,
    oneOff: false,
    categoryId: "groceries",
    categoryName: "Groceries",
    merchant: "Market",
    description: "Market",
    needsReview: false,
    excluded: false,
    notes: "",
    ...partial,
  };
}

const today = "2026-11-29";

const charges: LedgerCharge[] = [
  charge({ id: "n1", date: "2026-11-10", amount: 100, categoryId: "groceries", categoryName: "Groceries" }),
  charge({ id: "n2", date: "2026-11-28", amount: 50, categoryId: "dining", categoryName: "Dining" }),
  charge({
    id: "n3",
    date: "2026-11-05",
    amount: 200,
    rawAmount: 200,
    oneOff: true,
    categoryId: "celebration",
    categoryName: "Celebration",
    merchant: "Maple Hall",
  }),
  charge({ id: "o1", date: "2026-10-10", amount: 80, categoryId: "groceries", categoryName: "Groceries" }),
  charge({ id: "o2", date: "2026-10-28", amount: 40, categoryId: "dining", categoryName: "Dining" }),
  charge({ id: "o3", date: "2026-10-30", amount: 900, categoryId: "shopping", categoryName: "Shopping" }),
  charge({
    id: "o4",
    date: "2026-10-15",
    amount: 10_000,
    rawAmount: 10_000,
    oneOff: true,
    categoryId: "vehicles",
    categoryName: "Vehicles",
    merchant: "Atlas Motors",
  }),
  charge({ id: "s1", date: "2026-09-05", amount: 60, categoryId: "groceries", categoryName: "Groceries" }),
  charge({
    id: "s2",
    date: "2026-09-20",
    amount: 500,
    rawAmount: 500,
    oneOff: true,
    categoryId: "celebration",
    categoryName: "Celebration",
  }),
];

describe("month comparisons", () => {
  it("keeps an open month partial and compares it with full earlier months", () => {
    expect(partialCutoff("2026-11", today)).toBe(29);
    expect(partialCutoff("2026-11", "2026-11-30")).toBeNull();
    expect(partialCutoff("2026-10", today)).toBeNull();

    const comparison = compareTypicalMonth(charges, "2026-11", today);
    expect(comparison.partial).toBe(true);
    expect(comparison.throughDay).toBe(29);
    // Nov 5's $200 life event stays out. October includes the Oct 30 charge.
    expect(comparison.currentTypical).toBe(150);
    expect(comparison.currentTotal).toBe(350);
    expect(comparison.previous).toEqual({ month: "2026-10", typical: 1020 });
    expect(comparison.yearAgo).toEqual({ month: "2025-11", typical: null });
    expect(comparison.deltaVsPrevious.amount).toBe(-870);
    expect(comparison.deltaVsPrevious.tone).toBe("down");
    expect(comparison.deltaVsYearAgo.label).toBe("—");
    expect(comparison.average6).toEqual({ months: 2, window: 6, typical: 540 });
    expect(comparison.average12).toEqual({ months: 2, window: 12, typical: 540 });
    expect(comparison.deltaVsAverage6.amount).toBe(-390);
  });

  it("puts one-off life events back into every comparison when they are shown", () => {
    const shown = compareTypicalMonth(charges, "2026-11", today, "all");
    expect(shown.currentTotal).toBe(350);
    expect(shown.previous.typical).toBe(11_020);
    expect(shown.deltaVsPrevious.amount).toBe(350 - 11_020);
    const hidden = compareTypicalMonth(charges, "2026-11", today, "typical");
    expect(hidden.previous.typical).toBe(1_020);
  });

  it("keeps the 6-month and 12-month averages on different sets of full months", () => {
    const older = [
      charge({ id: "may", date: "2026-05-02", amount: 100 }),
      charge({ id: "jun", date: "2026-06-02", amount: 100 }),
      charge({ id: "jul", date: "2026-07-02", amount: 100 }),
      charge({
        id: "aug-only",
        date: "2026-08-02",
        amount: 5_000,
        oneOff: true,
        categoryId: "celebration",
        categoryName: "Celebration",
      }),
      charge({ id: "apr", date: "2026-04-02", amount: 300 }),
    ];
    const comparison = compareTypicalMonth([...charges, ...older], "2026-11", today);
    expect(comparison.average6).toEqual({ months: 5, window: 6, typical: 276 });
    expect(comparison.average12).toEqual({ months: 6, window: 12, typical: 280 });
  });

  it("compares a closed month with the full previous month, still on typical spending", () => {
    const comparison = compareTypicalMonth(charges, "2026-10", today);
    expect(comparison.partial).toBe(false);
    expect(comparison.throughDay).toBeNull();
    expect(comparison.currentTypical).toBe(1020);
    expect(comparison.currentTotal).toBe(11_020);
    expect(comparison.previous.typical).toBe(60);
  });

  it("uses the same month last year when that year has charges", () => {
    const lastYear = charge({
      id: "ly",
      date: "2025-11-04",
      amount: 90,
      categoryId: "groceries",
      categoryName: "Groceries",
    });
    const comparison = compareTypicalMonth([...charges, lastYear], "2026-11", today);
    expect(comparison.yearAgo).toEqual({ month: "2025-11", typical: 90 });
    expect(comparison.deltaVsYearAgo.amount).toBe(60);
  });

  it("leaves a month of only one-offs out of a category average", () => {
    const onlyLifeEvent = charge({
      id: "aug-party",
      date: "2026-08-12",
      amount: 4_000,
      rawAmount: 4_000,
      oneOff: true,
      categoryId: "celebration",
      categoryName: "Celebration",
    });
    const withAugust = [...charges, onlyLifeEvent];
    expect(categoryAverage(withAugust, "2026-11", "groceries")).toBe(70);
    expect(categoryAverage(withAugust, "2026-11", "celebration")).toBeNull();
    expect(gaugeFillPercent(70, 70)).toBe(75);
    expect(gaugeFillPercent(140, 70)).toBe(100);
    expect(gaugeFillPercent(35, 70)).toBe(38);
    expect(gaugeFillPercent(100, null)).toBe(0);
  });
});

describe("one-off exclusion", () => {
  it("leaves a large charge in typical spending until the flag is set", () => {
    const buyout = charge({
      id: "big",
      date: "2026-10-16",
      amount: 10_000,
      rawAmount: 10_000,
      oneOff: false,
      categoryId: "vehicles",
      categoryName: "Vehicles",
    });
    const withFlag = { ...buyout, oneOff: true };
    expect(
      sumCharges([buyout], { month: "2026-10", mode: "typical" }).total
    ).toBe(10_000);
    expect(
      sumCharges([withFlag], { month: "2026-10", mode: "typical" }).total
    ).toBe(0);
    expect(sumCharges([withFlag], { month: "2026-10", mode: "all" }).total).toBe(
      10_000
    );
    expect(oneOffTotal([withFlag], "2026-10", null)).toBe(10_000);
  });

  it("includes a one-off in the category comparison when life events are shown", () => {
    const shown = categoryDeltas(charges, "2026-10", today, false);
    const vehicles = shown.find((row) => row.categoryId === "vehicles");
    expect(vehicles?.amount).toBe(10_000);
    expect(vehicles?.previousTypical).toBe(0);
    expect(vehicles?.delta.label).toBe("new");

    const mixed = categoryDeltas(
      [
        ...charges,
        charge({
          id: "o-typical-vehicle",
          date: "2026-10-04",
          amount: 100,
          categoryId: "vehicles",
          categoryName: "Vehicles",
        }),
        charge({
          id: "s-vehicle",
          date: "2026-09-04",
          amount: 80,
          categoryId: "vehicles",
          categoryName: "Vehicles",
        }),
      ],
      "2026-10",
      today,
      false
    );
    const mixedVehicles = mixed.find((row) => row.categoryId === "vehicles");
    expect(mixedVehicles?.amount).toBe(10_100);
    expect(mixedVehicles?.delta.amount).toBe(10_020);

    const hiddenMixed = categoryDeltas(
      [
        ...charges,
        charge({
          id: "o-typical-vehicle",
          date: "2026-10-04",
          amount: 100,
          categoryId: "vehicles",
          categoryName: "Vehicles",
        }),
        charge({
          id: "s-vehicle",
          date: "2026-09-04",
          amount: 80,
          categoryId: "vehicles",
          categoryName: "Vehicles",
        }),
      ],
      "2026-10",
      today,
      true
    );
    const hiddenVehicles = hiddenMixed.find((row) => row.categoryId === "vehicles");
    expect(hiddenVehicles?.amount).toBe(100);
    expect(hiddenVehicles?.delta.amount).toBe(20);

    const hidden = categoryDeltas(charges, "2026-10", today, true);
    expect(hidden.some((row) => row.categoryId === "vehicles")).toBe(false);
    const shopping = hidden.find((row) => row.categoryId === "shopping");
    expect(shopping?.amount).toBe(900);
  });

  it("averages a category over 6 months, and reaches to 12 when those months have none", () => {
    const recent = charge({
      id: "w-sep",
      date: "2026-09-14",
      amount: 400,
      categoryId: "weddings",
      categoryName: "Weddings",
    });
    const again = charge({
      id: "w-nov",
      date: "2026-11-18",
      amount: 500,
      categoryId: "weddings",
      categoryName: "Weddings",
    });
    const withRecent = categoryDeltas([...charges, recent, again], "2026-11", today, true);
    const recentRow = withRecent.find((row) => row.categoryId === "weddings");
    expect(recentRow?.averageSpan).toBe(6);
    expect(recentRow?.average).toBe(200);
    expect(recentRow?.delta.label).toBe("+$500");

    const older = charge({
      id: "w-mar",
      date: "2026-03-12",
      amount: 2_400,
      categoryId: "weddings",
      categoryName: "Weddings",
    });
    const withOlder = categoryDeltas([...charges, older, again], "2026-11", today, true);
    const olderRow = withOlder.find((row) => row.categoryId === "weddings");
    expect(olderRow?.averageSpan).toBe(12);
    expect(olderRow?.average).toBe(800);
    expect(olderRow?.delta.label).toBe("+$500");
    expect(categoryAverageResult([...charges, older], "2026-11", "weddings").span).toBe(12);

    const ancient = charge({
      id: "w-old",
      date: "2025-10-02",
      amount: 900,
      categoryId: "weddings",
      categoryName: "Weddings",
    });
    const firstInAYear = categoryDeltas([...charges, ancient, again], "2026-11", today, true);
    expect(firstInAYear.find((row) => row.categoryId === "weddings")?.delta.label).toBe("new");
  });
});

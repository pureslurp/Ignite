import { describe, expect, it } from "vitest";
import type { LedgerCharge } from "@/lib/analytics/charges";
import {
  averageLabel,
  averageRepeatsPrevious,
  categoryDeltas,
  compareTypicalMonth,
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

describe("partial-month comparison", () => {
  it("cuts an open month off at today's day and applies that day to earlier months", () => {
    expect(partialCutoff("2026-11", today)).toBe(29);
    expect(partialCutoff("2026-11", "2026-11-30")).toBeNull();
    expect(partialCutoff("2026-10", today)).toBeNull();

    const comparison = compareTypicalMonth(charges, "2026-11", today);
    expect(comparison.partial).toBe(true);
    expect(comparison.throughDay).toBe(29);
    // Nov 5's $200 life event is out of the typical total. Oct 30 is past the cutoff.
    expect(comparison.currentTypical).toBe(150);
    expect(comparison.currentTotal).toBe(350);
    expect(comparison.previous).toEqual({ month: "2026-10", typical: 120 });
    expect(comparison.average?.months.sort()).toEqual(["2026-09", "2026-10"]);
    expect(comparison.average?.typical).toBe(90);
    expect(averageRepeatsPrevious(comparison)).toBe(false);
    expect(averageLabel(comparison.average!.months, comparison.throughDay)).toBe(
      "Typical Sep–Oct, days 1–29"
    );
    expect(comparison.deltaVsPrevious.amount).toBe(30);
    expect(comparison.deltaVsPrevious.tone).toBe("up");
    expect(comparison.deltaVsAverage.amount).toBe(60);
  });

  it("compares a closed month in full, still on typical spending", () => {
    const comparison = compareTypicalMonth(charges, "2026-10", today);
    expect(comparison.partial).toBe(false);
    expect(comparison.throughDay).toBeNull();
    expect(comparison.currentTypical).toBe(1020);
    expect(comparison.currentTotal).toBe(11_020);
    expect(comparison.previous?.typical).toBe(60);
    expect(averageRepeatsPrevious(comparison)).toBe(true);
    expect(averageLabel(["2026-09"])).toBe("Typical September");
  });

  it("leaves a month of only one-offs out of the typical average", () => {
    const onlyLifeEvent = charge({
      id: "aug-party",
      date: "2026-08-12",
      amount: 4_000,
      rawAmount: 4_000,
      oneOff: true,
      categoryId: "celebration",
      categoryName: "Celebration",
    });
    const comparison = compareTypicalMonth(
      [...charges, onlyLifeEvent],
      "2026-11",
      today
    );
    expect(comparison.average?.months.sort()).toEqual(["2026-09", "2026-10"]);
    expect(comparison.average?.typical).toBe(90);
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

  it("compares category bars typical to typical, even when the bar shows the one-off", () => {
    const shown = categoryDeltas(charges, "2026-10", today, false);
    const vehicles = shown.find((row) => row.categoryId === "vehicles");
    expect(vehicles?.amount).toBe(10_000);
    expect(vehicles?.previousTypical).toBe(0);
    expect(vehicles?.delta.label).toBe("—");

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
    expect(mixedVehicles?.delta.amount).toBe(20);

    const hidden = categoryDeltas(charges, "2026-10", today, true);
    expect(hidden.some((row) => row.categoryId === "vehicles")).toBe(false);
    const shopping = hidden.find((row) => row.categoryId === "shopping");
    expect(shopping?.amount).toBe(900);
  });
});

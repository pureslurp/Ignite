import { describe, expect, it } from "vitest";
import type { LedgerCharge } from "@/lib/analytics/charges";
import { detectRecurring } from "@/lib/analytics/recurring";

function charge(
  partial: Partial<LedgerCharge> & Pick<LedgerCharge, "id" | "date" | "amount" | "merchant">
): LedgerCharge {
  return {
    rawAmount: partial.amount,
    oneOff: false,
    categoryId: "bills",
    categoryName: "Bills",
    description: partial.merchant,
    needsReview: false,
    excluded: false,
    notes: "",
    ...partial,
  };
}

function monthly(
  merchant: string,
  amounts: Array<[string, number]>,
  extra?: Partial<LedgerCharge>
): LedgerCharge[] {
  return amounts.map(([date, amount], index) =>
    charge({
      id: `${merchant}-${index}`,
      date,
      amount,
      merchant,
      ...extra,
    })
  );
}

const range = { from: "2026-09", to: "2026-11" };

describe("recurring detection", () => {
  const history = [
    ...monthly("Northwind Mortgage", [
      ["2026-09-01", 1284.16],
      ["2026-10-01", 1284.16],
      ["2026-11-01", 1284.16],
    ], { categoryName: "Mortgage", categoryId: "mortgage" }),
    ...monthly("City Power", [
      ["2026-09-09", 118.4],
      ["2026-10-09", 124.1],
      ["2026-11-09", 121.55],
    ]),
    ...monthly("StreamBox", [
      ["2026-09-08", 15.99],
      ["2026-10-08", 15.99],
    ], { categoryName: "Entertainment", categoryId: "entertainment" }),
    ...monthly("Harbor Gym", [
      ["2026-09-11", 72],
      ["2026-10-11", 72],
      ["2026-11-11", 96],
    ], { categoryName: "Fitness", categoryId: "fitness" }),
    ...monthly("Paper Club", [
      ["2026-10-04", 11],
      ["2026-11-04", 11],
    ]),
    ...monthly("Ended Club", [
      ["2026-07-04", 9],
      ["2026-08-04", 9],
    ]),
    ...monthly("Harbor Market", [
      ["2026-09-03", 40],
      ["2026-09-10", 80],
      ["2026-09-18", 22],
      ["2026-10-02", 90],
    ], { categoryName: "Groceries", categoryId: "groceries" }),
    ...monthly("Lantern Diner", [
      ["2026-09-06", 20],
      ["2026-10-06", 80],
      ["2026-11-06", 15],
    ], { categoryName: "Dining", categoryId: "dining" }),
    ...monthly("Atlas Motors", [
      ["2026-09-16", 10_000],
      ["2026-10-16", 10_000],
    ], { oneOff: true, categoryName: "Vehicles", categoryId: "vehicles" }),
    charge({
      id: "once",
      date: "2026-10-16",
      amount: 10_000,
      merchant: "Single Buyout",
      oneOff: false,
    }),
  ];

  const found = detectRecurring(history, range, { partialEnd: true });
  const byMerchant = new Map(found.map((item) => [item.merchant, item]));

  it("marks a steady monthly charge on track and a gap as missing", () => {
    expect(byMerchant.get("Northwind Mortgage")?.status).toBe("on_track");
    expect(byMerchant.get("City Power")?.status).toBe("on_track");
    expect(byMerchant.get("StreamBox")?.status).toBe("missing");
    expect(byMerchant.get("StreamBox")?.statusLabel).toMatch(/still open/);
  });

  it("flags a new series, an ended one, and a changed amount", () => {
    expect(byMerchant.get("Paper Club")?.status).toBe("new");
    expect(byMerchant.get("Harbor Gym")?.status).toBe("amount_changed");
    expect(byMerchant.get("Harbor Gym")?.latestAmount).toBe(96);
    expect(byMerchant.get("Ended Club")?.status).toBe("ended");
  });

  it("stays quiet on shops, one-offs, and a single large charge", () => {
    expect(byMerchant.has("Harbor Market")).toBe(false);
    expect(byMerchant.has("Lantern Diner")).toBe(false);
    expect(byMerchant.has("Atlas Motors")).toBe(false);
    expect(byMerchant.has("Single Buyout")).toBe(false);
  });

  it("does not treat two identical life-event charges as a subscription", () => {
    const onlyLifeEvents = detectRecurring(
      monthly("Atlas Motors", [
        ["2026-09-16", 10_000],
        ["2026-10-16", 10_000],
      ], { oneOff: true }),
      range
    );
    expect(onlyLifeEvents).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { accountsCompatible, findCutoverMatch } from "@/lib/ingest/cutover";
import type { Transaction } from "@/types";

function tx(partial: Partial<Transaction> & Pick<Transaction, "id">): Transaction {
  return {
    date: "2026-10-02",
    amount: 116.08,
    description: "SHEETZ",
    categoryId: "gas",
    account: "CapOne_2026-10-02_transaction_download.csv",
    countsTowardSpending: true,
    exclusionReason: null,
    createdAt: 0,
    updatedAt: 0,
    ...partial,
  };
}

describe("accountsCompatible", () => {
  const file = "CapOne_2026-10-02_transaction_download.csv";

  it("matches Capital One labels to a CapOne filename", () => {
    expect(accountsCompatible("CapitalOne4436", file)).toBe(true);
    expect(accountsCompatible("Capital One 4436", file)).toBe(true);
    expect(accountsCompatible("CapOne", file)).toBe(true);
  });

  it("does not treat different Chase last-4s as the same account", () => {
    expect(
      accountsCompatible("Chase 5515", "Chase1057_Activity_20261002.csv")
    ).toBe(false);
    expect(
      accountsCompatible("Chase 5515", "Chase5515_Activity_20261002.csv")
    ).toBe(true);
  });
});

describe("findCutoverMatch", () => {
  it("adopts an exact hash with loose matching off", () => {
    const csv = tx({ id: "csv", dedupeHash: "abc" });
    const match = findCutoverMatch({
      dedupeHash: "abc",
      date: "2026-10-02",
      amount: 116.08,
      description: "Somewhere else",
      account: "Other",
      candidates: [csv],
    });
    expect(match?.id).toBe("csv");
  });

  it("loose-matches Sheetz on the same day even when the account string is odd", () => {
    const csv = tx({
      id: "csv",
      dedupeHash: "nope",
      account: "mystery-export.csv",
    });
    const match = findCutoverMatch({
      dedupeHash: "different",
      date: "2026-10-02",
      amount: 116.08,
      description: "Sheetz",
      account: "CapitalOne4436",
      looseBefore: "2026-10-03",
      candidates: [csv],
    });
    expect(match?.id).toBe("csv");
  });

  it("does not loose-match a later purchase of the same chain", () => {
    const csv = tx({
      id: "csv",
      date: "2026-11-01",
      amount: 12.5,
      description: "STARBUCKS STORE 1",
      account: "Chase 5515",
      dedupeHash: "nope",
    });
    const blocked = findCutoverMatch({
      dedupeHash: "different",
      date: "2026-11-03",
      amount: 12.5,
      description: "Starbucks",
      account: "Chase 5515",
      candidates: [csv],
    });
    expect(blocked).toBeUndefined();

    const allowed = findCutoverMatch({
      dedupeHash: "different",
      date: "2026-11-03",
      amount: 12.5,
      description: "Starbucks",
      account: "Chase 5515",
      looseBefore: "2026-11-02",
      candidates: [csv],
    });
    expect(allowed?.id).toBe("csv");
  });

  it("does not adopt a Chase 1057 row onto Chase 5515", () => {
    const csv = tx({
      id: "csv",
      dedupeHash: "nope",
      account: "Chase1057_Activity_20261002.csv",
      description: "SHEETZ",
    });
    const match = findCutoverMatch({
      dedupeHash: "different",
      date: "2026-10-02",
      amount: 116.08,
      description: "SHEETZ",
      account: "Chase 5515",
      looseBefore: "2026-10-03",
      candidates: [csv],
    });
    expect(match).toBeUndefined();
  });

  it("does not adopt a Capital One row onto Chase", () => {
    const csv = tx({
      id: "csv",
      dedupeHash: "nope",
      account: "CapOne_2026-10-02_transaction_download.csv",
      description: "SHEETZ",
    });
    const match = findCutoverMatch({
      dedupeHash: "different",
      date: "2026-10-02",
      amount: 116.08,
      description: "Sheetz",
      account: "Chase 5515",
      looseBefore: "2026-10-03",
      candidates: [csv],
    });
    expect(match).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import {
  compareTransactionSource,
  transactionSourceDisplay,
} from "@/lib/transaction-source";

describe("transactionSourceDisplay", () => {
  it("shows the ingest account label", () => {
    expect(
      transactionSourceDisplay({
        accountLabel: "Chase5515",
        account: "Chase5515",
      })
    ).toBe("Chase5515");
  });

  it("falls back to account when the label is empty", () => {
    expect(
      transactionSourceDisplay({
        account: "AppleCard",
        originalCsvName: "ignored.csv",
      })
    ).toBe("AppleCard");
  });

  it("falls back to the CSV file name when account is empty", () => {
    expect(
      transactionSourceDisplay({
        account: "  ",
        originalCsvName: "Chase5515_Activity.csv",
      })
    ).toBe("Chase5515_Activity.csv");
  });

  it("shows a dash when account and CSV name are empty", () => {
    expect(transactionSourceDisplay({ account: "" })).toBe("—");
  });
});

describe("compareTransactionSource", () => {
  it("sorts alphabetically by the displayed source", () => {
    const rows = [
      { account: "Venmo" },
      { accountLabel: "AppleCard", account: "AppleCard" },
      { account: "Chase5515" },
      { account: "", originalCsvName: "legacy.csv" },
    ];
    const sorted = [...rows].sort(compareTransactionSource);
    expect(sorted.map(transactionSourceDisplay)).toEqual([
      "AppleCard",
      "Chase5515",
      "legacy.csv",
      "Venmo",
    ]);
  });
});

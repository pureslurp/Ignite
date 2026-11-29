import { describe, expect, it } from "vitest";
import { rowFromMapping } from "@/lib/csv/parse";

describe("rowFromMapping refunds", () => {
  it("treats a positive Chase card return as a refund, not spend", () => {
    const row = rowFromMapping(
      {
        "Transaction Date": "02/01/2026",
        "Post Date": "02/02/2026",
        Description: "EXAMPLE MARKETPLACE",
        Category: "Shopping",
        Type: "Return",
        Amount: "18.50",
        Memo: "",
      },
      {
        dateCol: "Post Date",
        amountCol: "Amount",
        descriptionCol: "Description",
      }
    );
    expect(row).not.toBeNull();
    expect(row!.amount).toBeCloseTo(-18.5);
    expect(row!.date).toBe("2026-02-02");
  });

  it("keeps a negative Chase card purchase as spend", () => {
    const row = rowFromMapping(
      {
        "Transaction Date": "02/01/2026",
        "Post Date": "02/02/2026",
        Description: "EXAMPLE GROCER",
        Category: "Groceries",
        Type: "Sale",
        Amount: "-42.10",
        Memo: "",
      },
      {
        dateCol: "Post Date",
        amountCol: "Amount",
        descriptionCol: "Description",
      }
    );
    expect(row!.amount).toBeCloseTo(42.1);
  });

  it("still treats a Chase card payoff as a credit", () => {
    const row = rowFromMapping(
      {
        "Transaction Date": "02/25/2026",
        "Post Date": "02/25/2026",
        Description: "AUTOMATIC PAYMENT - THANK",
        Category: "",
        Type: "Payment",
        Amount: "100.00",
        Memo: "",
      },
      {
        dateCol: "Post Date",
        amountCol: "Amount",
        descriptionCol: "Description",
      }
    );
    expect(row!.amount).toBeCloseTo(-100);
  });

  it("does not treat a positive Apple Card purchase as a refund", () => {
    const row = rowFromMapping(
      {
        "Transaction Date": "03/29/2026",
        "Clearing Date": "03/30/2026",
        Description: "COFFEE SHOP",
        Merchant: "Coffee Shop",
        Category: "Other",
        Type: "Purchase",
        "Amount (USD)": "10.37",
        "Purchased By": "Test",
      },
      {
        dateCol: "Clearing Date",
        amountCol: "Amount (USD)",
        descriptionCol: "Description",
        merchantCol: "Merchant",
      }
    );
    expect(row!.amount).toBeCloseTo(10.37);
  });

  it("leaves a positive sheet amount as spend when it is not a card file", () => {
    const row = rowFromMapping(
      {
        Date: "11/01/2026",
        Amount: "12.00",
        Description: "PARKING METER",
      },
      {
        dateCol: "Date",
        amountCol: "Amount",
        descriptionCol: "Description",
      }
    );
    expect(row!.amount).toBeCloseTo(12);
  });
});

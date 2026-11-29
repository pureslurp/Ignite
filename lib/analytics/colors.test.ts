import { describe, expect, it } from "vitest";
import { displayCategoryColor } from "@/lib/analytics/colors";

describe("display category colors", () => {
  it("keeps readable live colors", () => {
    expect(displayCategoryColor("#22c55e")).toBe("#22c55e");
    expect(displayCategoryColor("#f97316")).toBe("#f97316");
    expect(displayCategoryColor("#1B3A4B")).toBe("#1B3A4B");
  });

  it("remaps white, black, and neon for display only", () => {
    expect(displayCategoryColor("#ffffff")).not.toBe("#ffffff");
    expect(displayCategoryColor("#fff")).not.toBe("#fff");
    expect(displayCategoryColor("#000000")).not.toBe("#000000");
    expect(displayCategoryColor("#111111")).not.toBe("#111111");
    expect(displayCategoryColor("#ffff00")).not.toBe("#ffff00");
    expect(displayCategoryColor("#00ff00")).not.toBe("#00ff00");
    expect(displayCategoryColor("#ffffff")).not.toBe(displayCategoryColor("#000000"));
  });
});

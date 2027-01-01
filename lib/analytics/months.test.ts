import { describe, expect, it } from "vitest";
import {
  detroitToday,
  overviewDefaultMonth,
  resolveSummaryToday,
} from "@/lib/analytics/months";

describe("summary today", () => {
  it("uses America/Detroit, which is still the previous day after 7pm", () => {
    const late = new Date("2026-11-29T00:30:00.000Z");
    expect(detroitToday(late)).toBe("2026-11-28");
    expect(detroitToday(new Date("2026-11-28T15:00:00.000Z"))).toBe("2026-11-28");
  });

  it("accepts a civil-date override and rejects anything else", () => {
    const now = new Date("2026-11-29T00:30:00.000Z");
    expect(resolveSummaryToday(null, now)).toEqual({
      ok: true,
      today: "2026-11-28",
    });
    expect(resolveSummaryToday(" 2026-11-15 ", now)).toEqual({
      ok: true,
      today: "2026-11-15",
    });
    expect(resolveSummaryToday("2026-11-31", now).ok).toBe(false);
    expect(resolveSummaryToday("11/28/2026", now).ok).toBe(false);
  });
});

describe("overview default month", () => {
  it("stays on the current month when that month has any stored row", () => {
    expect(
      overviewDefaultMonth("2027-01", ["2027-01-01", "2026-12-18"])
    ).toBe("2027-01");
  });

  it("opens on the previous month when the current month has no rows", () => {
    expect(overviewDefaultMonth("2027-01", ["2026-12-04", "2026-12-31"])).toBe(
      "2026-12"
    );
  });

  it("treats any stored date in a month as a row, including excluded charges", () => {
    expect(overviewDefaultMonth("2027-01", ["2026-12-09"])).toBe("2026-12");
  });

  it("keeps walking back when the previous month is also empty", () => {
    expect(
      overviewDefaultMonth("2027-01", ["2026-11-28", "2026-09-03"])
    ).toBe("2026-11");
  });

  it("stays on the current month when no stored month has rows", () => {
    expect(overviewDefaultMonth("2027-01", [])).toBe("2027-01");
  });

  it("ignores future months and malformed dates", () => {
    expect(
      overviewDefaultMonth("2027-01", ["2027-02-01", "not-a-date", "2026-13-01"])
    ).toBe("2027-01");
  });
});

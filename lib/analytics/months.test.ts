import { describe, expect, it } from "vitest";
import {
  detroitToday,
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
